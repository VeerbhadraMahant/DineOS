import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requireSupabaseDb: vi.fn() }));
vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  requireSupabaseDb: mocks.requireSupabaseDb,
}));

import { makeGameMove } from '@/services/games';
import { createGame, gameSnapshot, setupGamesSchema, submitMove } from './games';
import { type Fixtures, one, rows, seed, setupSchema } from './setup';

// Row locking needs separate connections: see tests/integration/game-moves-postgres.test.ts.
const db = new PGlite({ extensions: { pgcrypto } });
let fx: Fixtures;

/** The Supabase calls makeGameMove() uses, run against the migrated schema. */
const client = {
  from: (table: string) => ({
    select: () => {
      const filters: [string, unknown][] = [];
      const load = async () => {
        const where = filters.map(([column], i) => `t.${column} = $${i + 1}`).join(' AND ');
        const found = await rows(
          db,
          `SELECT to_jsonb(t) AS row FROM ${table} t WHERE ${where} ORDER BY t.created_at`,
          filters.map(([, value]) => value)
        );
        return found.map((r) => r.row);
      };
      const query = {
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        maybeSingle: async () => ({ data: (await load())[0] ?? null, error: null }),
        returns: async () => ({ data: await load(), error: null }),
      };
      return query;
    },
  }),
  // Named arguments, as PostgREST sends them, so a renamed parameter fails here too.
  rpc: async (fn: string, params: Record<string, unknown>) => {
    const args = Object.keys(params).map((name, i) => `${name} => $${i + 1}`).join(', ');
    try {
      const { result } = await one(db, `SELECT public.${fn}(${args}) AS result`, Object.values(params));
      return { data: result, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },
};

beforeAll(async () => {
  await setupSchema(db);
  await setupGamesSchema(db);
  fx = await seed(db);
}, 60_000);

beforeEach(() => {
  mocks.requireSupabaseDb.mockReturnValue(client);
});

afterAll(() => db.close());

const conflict = (message: string) => ({ statusCode: 409, message: expect.stringContaining(message) });

describe('makeGameMove', () => {
  it('plays a normal game in turn and records every move once', async () => {
    const { gameId, host, guest } = await createGame(db, fx, 'TIC_TAC_TOE');
    // X takes the top row.
    await makeGameMove(host.dining, gameId, { cell: 0 });
    await makeGameMove(guest.dining, gameId, { cell: 3 });
    await makeGameMove(host.dining, gameId, { cell: 1 });
    await makeGameMove(guest.dining, gameId, { cell: 4 });
    const final = await makeGameMove(host.dining, gameId, { cell: 2 });

    expect(final).toMatchObject({ status: 'COMPLETED', winnerPlayerId: host.id });
    const { game, moves } = await gameSnapshot(db, gameId);
    expect(game.state_version).toBe(5);
    expect(moves.map((m) => m.move_number)).toEqual([1, 2, 3, 4, 5]);
    await expect(makeGameMove(guest.dining, gameId, { cell: 5 })).rejects.toMatchObject(conflict('not active'));
  });

  it('accepts only one of two moves sent at the same time by one player', async () => {
    const { gameId, host, guest } = await createGame(db, fx, 'TIC_TAC_TOE');
    const results = await Promise.allSettled([
      makeGameMove(host.dining, gameId, { cell: 0 }),
      makeGameMove(host.dining, gameId, { cell: 8 }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: conflict('has changed') });
    const { game, moves } = await gameSnapshot(db, gameId);
    expect(moves).toHaveLength(1);
    expect(game.state.board.filter(Boolean)).toEqual(['X']);
    expect(game.current_turn_player_id).toBe(guest.id);
  });

  it('never loses a choice when both players commit at once in a game without turns', async () => {
    const { gameId, host, guest } = await createGame(db, fx, 'ROCK_PAPER_SCISSORS');
    const choices = [
      { player: host, choice: 'ROCK' },
      { player: guest, choice: 'SCISSORS' },
    ];
    const play = ({ player, choice }: (typeof choices)[number]) =>
      makeGameMove(player.dining, gameId, { choice });
    const results = await Promise.allSettled(choices.map(play));

    const rejected = results.findIndex((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    await play(choices[rejected]);

    const { game, players, moves } = await gameSnapshot(db, gameId);
    expect(moves).toHaveLength(2);
    expect(game.state.history).toEqual([
      { round: 1, choices: { [host.id]: 'ROCK', [guest.id]: 'SCISSORS' }, winnerPlayerId: host.id },
    ]);
    expect(players.find((p) => p.id === host.id)?.score).toBe(1);
  });

  it('rejects an out-of-turn player with a conflict and writes nothing', async () => {
    const { gameId, guest } = await createGame(db, fx, 'CONNECT_FOUR');
    const before = await gameSnapshot(db, gameId);
    await expect(makeGameMove(guest.dining, gameId, { column: 0 })).rejects.toMatchObject(conflict('your turn'));
    expect(await gameSnapshot(db, gameId)).toEqual(before);
  });
});

describe('rpc_submit_game_move', () => {
  it.each([
    ['an old version', 0, 'has changed'],
    ['a future version', 2, 'has changed'],
    ['no version', null, 'has changed'],
    ['the current version but the wrong player', 1, 'your turn'],
  ])('rejects %s without touching state, scores or history', async (_name, version, message) => {
    const { gameId, host, guest } = await createGame(db, fx, 'TIC_TAC_TOE');
    await submitMove(db, fx, gameId, host.id, 0, guest.id);
    const before = await gameSnapshot(db, gameId);
    await expect(submitMove(db, fx, gameId, host.id, version)).rejects.toThrow(
      new RegExp(`RESTRO_ERR:409:.*${message}`)
    );
    expect(await gameSnapshot(db, gameId)).toEqual(before);
  });

  it('exists in one version only, callable only by the service role', async () => {
    const found = await rows(
      db,
      `SELECT has_function_privilege('anon', oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated,
              has_function_privilege('service_role', oid, 'EXECUTE') AS service
       FROM pg_proc WHERE proname = 'rpc_submit_game_move'`
    );
    expect(found).toEqual([{ anon: false, authenticated: false, service: true }]);
  });
});
