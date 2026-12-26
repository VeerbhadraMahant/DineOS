import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGame, gameSnapshot, setupGamesSchema, submitMove } from '../sql/games';
import { type Db, type Fixtures, one, seed, setupSchema } from '../sql/setup';
import { assertDisposablePinTestDatabaseUrl, assertPinTestResetAllowed } from './pin-test-database-guard';

// Runs in its own throwaway database on the disposable local or CI PostgreSQL server.
const sourceUrl = process.env.PIN_TEST_DATABASE_URL;

describe.skipIf(!sourceUrl)('simultaneous game moves on real PostgreSQL', () => {
  const database = `dineos_games_${randomUUID().replaceAll('-', '')}`;
  const clients: Client[] = [];
  let admin: Client;
  let first: Db;
  let second: Db;
  let monitor: Db;
  let fx: Fixtures;

  const connect = async (connectionString: string) => {
    const client = new Client({ connectionString });
    await client.connect();
    return client;
  };

  beforeAll(async () => {
    const target = assertDisposablePinTestDatabaseUrl(sourceUrl!);
    assertPinTestResetAllowed();
    admin = await connect(target.connectionString);
    await admin.query(`CREATE DATABASE ${database}`);
    const url = new URL(target.connectionString);
    url.pathname = `/${database}`;
    [first, second, monitor] = await Promise.all(
      [0, 1, 2].map(async () => {
        const client = await connect(url.href);
        clients.push(client);
        return {
          query: (sql: string, params?: unknown[]) => client.query(sql, params),
          exec: (sql: string) => client.query(sql),
        };
      })
    );
    await setupSchema(monitor);
    await setupGamesSchema(monitor);
    fx = await seed(monitor);
  }, 60_000);

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.end()));
    await admin?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin?.end();
  });

  it.each(['TIC_TAC_TOE', 'ROCK_PAPER_SCISSORS'] as const)(
    'commits one of two %s moves made from the same state',
    async (gameType) => {
      const { gameId, host, guest } = await createGame(monitor, fx, gameType);
      const [holder, waiter] = await Promise.all(
        [first, second].map(async (db) => (await one(db, 'SELECT pg_backend_pid() AS pid')).pid)
      );

      await first.exec('BEGIN');
      try {
        await submitMove(first, fx, gameId, host.id, 0, gameType === 'TIC_TAC_TOE' ? guest.id : null);
        // In tic-tac-toe the guest would be next, so only the version can reject this move.
        let settled = false;
        const pending = submitMove(second, fx, gameId, guest.id, 0).finally(() => (settled = true));
        pending.catch(() => {});

        const deadline = Date.now() + 5_000;
        const blocked = async () =>
          (await one(monitor, 'SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked', [holder, waiter]))
            .blocked;
        while (!(await blocked())) {
          if (settled || Date.now() > deadline) throw new Error('The second move never waited for the first.');
        }
        await first.exec('COMMIT');
        await expect(pending).rejects.toThrow(/RESTRO_ERR:409:.*has changed/);
      } finally {
        await first.exec('ROLLBACK');
      }

      const { game, players, moves } = await gameSnapshot(monitor, gameId);
      expect(game).toMatchObject({ state: { by: host.id }, state_version: 1 });
      expect(moves.map((m) => m.player_id)).toEqual([host.id]);
      expect(players.find((p) => p.id === guest.id)?.score).toBe(0);
    }
  );
});
