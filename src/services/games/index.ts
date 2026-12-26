import 'server-only';
import { requireSupabaseDb, unwrapData, unwrapList, unwrapMaybe, unwrapVoid } from '@/lib/db';
import { DomainError } from '@/lib/errors';
import { mapGame, mapGameMove, mapGamePlayer } from '@/lib/supabase/mappers';
import { createGameSchema, respondGameSchema } from '@/lib/validations/schemas';
import {
  applyGameMove,
  createInitialGameState,
  sanitizeGameStateForPlayer,
  type GameType,
} from '@/services/games/logic';
import type {
  DbGameMoveRow,
  DbGamePlayerRow,
  DbGameRow,
  DbRestaurantRow,
  DbRestaurantTableRow,
  DbTableSessionRow,
  GamePlayerModel,
} from '@/types/database';

export interface DiningPlayerContext {
  restaurantId: string;
  tableId: string;
  tableNumber: string;
  tableSessionId: string;
  customerId: string | null;
  guestSessionId: string | null;
  displayName: string;
}

function isSameIdentity(
  player: { customerId: string | null; guestSessionId: string | null },
  dining: DiningPlayerContext
): boolean {
  if (dining.customerId && player.customerId === dining.customerId) return true;
  if (dining.guestSessionId && player.guestSessionId === dining.guestSessionId) return true;
  return false;
}

export async function listGamesWorkspace(dining: DiningPlayerContext) {
  const db = requireSupabaseDb();

  const rest = unwrapMaybe(
    await db
      .from('restaurants')
      .select('ordering_preferences')
      .eq('id', dining.restaurantId)
      .maybeSingle<Pick<DbRestaurantRow, 'ordering_preferences'>>(),
    'gamesWorkspaceRestaurant'
  );

  if (rest && !rest.ordering_preferences?.enableGames) {
    return { gamesEnabled: false, games: [], otherTables: [] };
  }

  const nowIso = new Date().toISOString();
  unwrapVoid(
    await db
      .from('games')
      .update({ status: 'EXPIRED', updated_at: nowIso })
      .eq('restaurant_id', dining.restaurantId)
      .eq('status', 'PENDING_INVITE')
      .lt('expires_at', nowIso),
    'expireStaleGames'
  );

  const [hostGames, invitedGames, activeSessionRows] = await Promise.all([
    unwrapList(
      await db
        .from('games')
        .select('*')
        .eq('restaurant_id', dining.restaurantId)
        .eq('host_session_id', dining.tableSessionId)
        .order('created_at', { ascending: false })
        .limit(30)
        .returns<DbGameRow[]>(),
      'gamesAsHost'
    ),
    unwrapList(
      await db
        .from('games')
        .select('*')
        .eq('restaurant_id', dining.restaurantId)
        .eq('invited_session_id', dining.tableSessionId)
        .order('created_at', { ascending: false })
        .limit(30)
        .returns<DbGameRow[]>(),
      'gamesAsInvited'
    ),
    unwrapList(
      await db
        .from('table_sessions')
        .select('id, table_id')
        .eq('restaurant_id', dining.restaurantId)
        .eq('status', 'ACTIVE')
        .neq('id', dining.tableSessionId)
        .returns<Array<Pick<DbTableSessionRow, 'id' | 'table_id'>>>(),
      'otherActiveGameSessions'
    ),
  ]);

  const gameById = new Map<string, DbGameRow>();
  for (const g of hostGames) gameById.set(g.id, g);
  for (const g of invitedGames) gameById.set(g.id, g);

  const sessionGames = Array.from(gameById.values())
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 30)
    .map(mapGame);

  const otherTableIds = Array.from(new Set(activeSessionRows.map((s) => s.table_id)));
  const gameIds = sessionGames.map((g) => g.id);

  const [playerRows, tableRows] = await Promise.all([
    gameIds.length > 0
      ? unwrapList(
          await db.from('game_players').select('*').in('game_id', gameIds).returns<DbGamePlayerRow[]>(),
          'workspaceGamePlayers'
        )
      : [],
    otherTableIds.length > 0
      ? unwrapList(
          await db
            .from('restaurant_tables')
            .select('id, table_number')
            .in('id', otherTableIds)
            .returns<Array<Pick<DbRestaurantTableRow, 'id' | 'table_number'>>>(),
          'workspaceOtherTables'
        )
      : [],
  ]);

  const tableNumMap = new Map(tableRows.map((t) => [t.id, t.table_number]));
  const otherTables = activeSessionRows.map((s) => ({
    tableId: s.table_id,
    tableNumber: tableNumMap.get(s.table_id) ?? 'Table',
    sessionId: s.id,
  }));

  const playersByGame = new Map<string, GamePlayerModel[]>();
  for (const pRow of playerRows) {
    const p = mapGamePlayer(pRow);
    const arr = playersByGame.get(p.gameId) ?? [];
    arr.push(p);
    playersByGame.set(p.gameId, arr);
  }

  return {
    gamesEnabled: true,
    games: sessionGames.map((g) => {
      const gPlayers = playersByGame.get(g.id) ?? [];
      const me = gPlayers.find((p) => isSameIdentity(p, dining)) ?? null;
      return {
        ...g,
        state: sanitizeGameStateForPlayer(g.gameType as GameType, g.state, me?.id ?? null),
        players: gPlayers.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          symbolOrSlot: p.symbolOrSlot,
          score: p.score,
          status: p.status,
          tableId: p.tableId,
          isMe: me?.id === p.id,
        })),
      };
    }),
    otherTables,
  };
}

export async function createGame(dining: DiningPlayerContext, rawInput: unknown) {
  const parsed = createGameSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DomainError(parsed.error.issues[0]?.message || 'Invalid game configuration', 400);
  }
  const input = parsed.data;
  const db = requireSupabaseDb();

  const rest = unwrapMaybe(
    await db
      .from('restaurants')
      .select('ordering_preferences')
      .eq('id', dining.restaurantId)
      .maybeSingle<Pick<DbRestaurantRow, 'ordering_preferences'>>(),
    'createGameCheckRestaurant'
  );

  if (rest && !rest.ordering_preferences?.enableGames) {
    throw new DomainError('Table mini-games are currently disabled by this restaurant.', 403);
  }

  let invitedTableId = dining.tableId;
  let invitedSessionId = dining.tableSessionId;

  if (input.mode === 'CROSS_TABLE') {
    if (!input.invitedTableId) {
      throw new DomainError('Select an opponent table for cross-table play.', 400);
    }
    const targetSession = unwrapMaybe(
      await db
        .from('table_sessions')
        .select('id, table_id')
        .eq('restaurant_id', dining.restaurantId)
        .eq('table_id', input.invitedTableId)
        .eq('status', 'ACTIVE')
        .maybeSingle<Pick<DbTableSessionRow, 'id' | 'table_id'>>(),
      'createGameTargetSession'
    );

    if (!targetSession) {
      throw new DomainError('Invited table does not have an active dining session.', 404);
    }
    invitedTableId = targetSession.table_id;
    invitedSessionId = targetSession.id;
  }

  const slot1 =
    input.gameType === 'TIC_TAC_TOE' ? 'X' : input.gameType === 'CONNECT_FOUR' ? 'R' : 'P1';

  const createdRow = unwrapData<DbGameRow>(
    await db.rpc('rpc_create_game', {
      p_restaurant_id: dining.restaurantId,
      p_game_type: input.gameType,
      p_mode: input.mode,
      p_host_table_id: dining.tableId,
      p_host_session_id: dining.tableSessionId,
      p_invited_table_id: invitedTableId,
      p_invited_session_id: invitedSessionId,
      p_initial_state: createInitialGameState(input.gameType),
      p_customer_id: dining.customerId,
      p_guest_session_id: dining.guestSessionId,
      p_display_name: input.displayName || dining.displayName || `Table ${dining.tableNumber}`,
      p_slot: slot1,
      p_expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    }),
    'rpc_create_game'
  );

  return mapGame(createdRow);
}

export async function getGameDetail(dining: DiningPlayerContext, gameId: string) {
  const db = requireSupabaseDb();
  const gameRow = unwrapMaybe(
    await db
      .from('games')
      .select('*')
      .eq('id', gameId)
      .eq('restaurant_id', dining.restaurantId)
      .maybeSingle<DbGameRow>(),
    'getGameDetail'
  );

  if (!gameRow) throw new DomainError('Game not found.', 404);
  const game = mapGame(gameRow);

  if (
    game.hostSessionId !== dining.tableSessionId &&
    game.invitedSessionId !== dining.tableSessionId
  ) {
    throw new DomainError('You do not have access to this game.', 403);
  }

  const [playerRows, moveRows] = await Promise.all([
    unwrapList(
      await db.from('game_players').select('*').eq('game_id', game.id).returns<DbGamePlayerRow[]>(),
      'getGameDetailPlayers'
    ),
    unwrapList(
      await db
        .from('game_moves')
        .select('*')
        .eq('game_id', game.id)
        .order('move_number', { ascending: true })
        .returns<DbGameMoveRow[]>(),
      'getGameDetailMoves'
    ),
  ]);

  const players = playerRows.map(mapGamePlayer);
  const me = players.find((p) => isSameIdentity(p, dining)) ?? null;

  return {
    game: {
      ...game,
      state: sanitizeGameStateForPlayer(game.gameType as GameType, game.state, me?.id ?? null),
    },
    players: players.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      symbolOrSlot: p.symbolOrSlot,
      score: p.score,
      status: p.status,
      tableId: p.tableId,
      isMe: me?.id === p.id,
    })),
    moves: moveRows.map(mapGameMove),
  };
}

export async function respondToGameInvite(
  dining: DiningPlayerContext,
  gameId: string,
  rawInput: unknown
) {
  const parsed = respondGameSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DomainError(parsed.error.issues[0]?.message || 'Invalid response', 400);
  }
  const input = parsed.data;
  const db = requireSupabaseDb();

  const rpcRes = unwrapData<{ outcome: 'EXPIRED' | 'OK'; game?: DbGameRow }>(
    await db.rpc('rpc_respond_game_invite', {
      p_restaurant_id: dining.restaurantId,
      p_game_id: gameId,
      p_table_id: dining.tableId,
      p_table_session_id: dining.tableSessionId,
      p_customer_id: dining.customerId,
      p_guest_session_id: dining.guestSessionId,
      p_display_name: input.displayName || dining.displayName || `Table ${dining.tableNumber}`,
      p_action: input.action,
    }),
    'rpc_respond_game_invite'
  );

  if (rpcRes.outcome === 'EXPIRED' || !rpcRes.game) {
    throw new DomainError('This game invitation has expired.', 410);
  }

  return mapGame(rpcRes.game);
}

export async function makeGameMove(
  dining: DiningPlayerContext,
  gameId: string,
  payload: Record<string, unknown>
) {
  const db = requireSupabaseDb();

  const gameRow = unwrapMaybe(
    await db
      .from('games')
      .select('*')
      .eq('id', gameId)
      .eq('restaurant_id', dining.restaurantId)
      .maybeSingle<DbGameRow>(),
    'makeMoveFindGame'
  );

  if (!gameRow) throw new DomainError('Game not found.', 404);
  if (gameRow.status !== 'ACTIVE') {
    throw new DomainError('Game is not active.', 409);
  }
  const game = mapGame(gameRow);

  const playerRows = unwrapList(
    await db.from('game_players').select('*').eq('game_id', game.id).returns<DbGamePlayerRow[]>(),
    'makeMovePlayers'
  );
  const players = playerRows.map(mapGamePlayer);
  const me = players.find((p) => isSameIdentity(p, dining));
  if (!me || me.status !== 'ACCEPTED') {
    throw new DomainError('You are not an active participant in this game.', 403);
  }

  if (game.currentTurnPlayerId && game.currentTurnPlayerId !== me.id) {
    throw new DomainError('Wait for your turn.', 409);
  }

  let moveOutcome;
  try {
    moveOutcome = applyGameMove({
      gameType: game.gameType as GameType,
      state: game.state,
      playerId: me.id,
      playerSlot: me.symbolOrSlot,
      allPlayers: players.map((p) => ({
        id: p.id,
        symbolOrSlot: p.symbolOrSlot,
        displayName: p.displayName,
        score: p.score,
      })),
      currentTurnPlayerId: game.currentTurnPlayerId,
      payload,
    });
  } catch (err) {
    throw new DomainError(err instanceof Error ? err.message : 'Invalid move', 400);
  }

  const updatedRow = unwrapData<DbGameRow>(
    await db.rpc('rpc_submit_game_move', {
      p_restaurant_id: dining.restaurantId,
      p_game_id: game.id,
      p_player_id: me.id,
      // Must come from the row the move was validated against, never a fresh read.
      p_expected_version: gameRow.state_version,
      p_move_payload: payload,
      p_next_state: moveOutcome.nextState,
      p_next_turn_player_id: moveOutcome.nextTurnPlayerId,
      p_completed: moveOutcome.completed,
      p_winner_player_id: moveOutcome.winnerPlayerId,
      p_player_scores: moveOutcome.playerScores ?? null,
    }),
    'rpc_submit_game_move'
  );

  const updated = mapGame(updatedRow);
  return {
    ...updated,
    state: sanitizeGameStateForPlayer(updated.gameType as GameType, updated.state, me.id),
  };
}
