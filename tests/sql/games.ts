import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInitialGameState, type GameType } from '@/services/games/logic';
import { type Db, type Fixtures, one, rows, rpc } from './setup';

/** Run after setupSchema(). */
export async function setupGamesSchema(db: Db) {
  const file = path.resolve(__dirname, '../../supabase/migrations/00028_atomic_game_moves.sql');
  await db.exec(readFileSync(file, 'utf8'));
}

/** An active two-player game. The host moves first in turn-based games. */
export async function createGame(db: Db, fx: Fixtures, gameType: GameType) {
  const tableId: string = (
    await one(
      db,
      'INSERT INTO restaurant_tables (restaurant_id, table_number, qr_token) VALUES ($1, $2, $2) RETURNING id',
      [fx.restaurantId, randomUUID()]
    )
  ).id;
  const sessionId: string = (
    await one(db, 'INSERT INTO table_sessions (restaurant_id, table_id) VALUES ($1, $2) RETURNING id', [
      fx.restaurantId, tableId,
    ])
  ).id;
  const gameId: string = (
    await one(
      db,
      `INSERT INTO games (restaurant_id, game_type, status, host_table_id, host_session_id, state, expires_at)
       VALUES ($1, $2::game_type, 'ACTIVE', $3, $4, $5::jsonb, NOW() + interval '1 hour') RETURNING id`,
      [fx.restaurantId, gameType, tableId, sessionId, JSON.stringify(createInitialGameState(gameType))]
    )
  ).id;
  const player = async (slot: string) => {
    const guestSessionId = randomUUID();
    const { id } = await one(
      db,
      `INSERT INTO game_players (restaurant_id, game_id, table_id, table_session_id, guest_session_id,
         display_name, symbol_or_slot, status)
       VALUES ($1, $2, $3, $4, $5, $6, $6, 'ACCEPTED') RETURNING id`,
      [fx.restaurantId, gameId, tableId, sessionId, guestSessionId, slot]
    );
    return {
      id: id as string,
      dining: {
        restaurantId: fx.restaurantId,
        tableId,
        tableNumber: '1',
        tableSessionId: sessionId,
        customerId: null,
        guestSessionId,
        displayName: slot,
      },
    };
  };
  const host = await player('X');
  const guest = await player('O');
  if (gameType === 'TIC_TAC_TOE' || gameType === 'CONNECT_FOUR') {
    await rows(db, 'UPDATE games SET current_turn_player_id = $2 WHERE id = $1', [gameId, host.id]);
  }
  return { gameId, host, guest };
}

/** Calls the RPC directly, the way a caller with possibly outdated data would. */
export function submitMove(
  db: Db,
  fx: Fixtures,
  gameId: string,
  playerId: string,
  expectedVersion: number | null,
  nextTurnPlayerId: string | null = null
) {
  return rpc(db, 'rpc_submit_game_move', [
    fx.restaurantId, gameId, playerId, expectedVersion, { cell: 0 }, { by: playerId }, nextTurnPlayerId,
    false, null, { [playerId]: 7 },
  ]);
}

/** Everything a move may write, for checking that a rejected one wrote nothing. */
export async function gameSnapshot(db: Db, gameId: string) {
  return {
    game: (await one(db, 'SELECT to_jsonb(g) AS row FROM games g WHERE id = $1', [gameId])).row,
    players: await rows(db, 'SELECT id, score FROM game_players WHERE game_id = $1 ORDER BY id', [gameId]),
    moves: await rows(
      db,
      'SELECT player_id, move_number, move_payload FROM game_moves WHERE game_id = $1 ORDER BY move_number',
      [gameId]
    ),
  };
}
