'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Gamepad2, Trophy, Users, X } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Select, Spinner } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { useRestaurantRealtime } from '@/hooks/useRestaurantRealtime';
import type { GameType } from '@/services/games/logic';

interface GamePlayerView {
  id: string;
  displayName: string;
  symbolOrSlot: string;
  score: number;
  status: string;
  isMe: boolean;
}

interface GameRowView {
  id: string;
  restaurantId: string;
  gameType: GameType;
  mode: 'SAME_TABLE' | 'CROSS_TABLE';
  status: 'PENDING_INVITE' | 'ACTIVE' | 'COMPLETED' | 'DECLINED' | 'EXPIRED';
  currentTurnPlayerId: string | null;
  winnerPlayerId: string | null;
  state: Record<string, unknown>;
  players: GamePlayerView[];
}

export function CustomerGamesClient() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [gamesEnabled, setGamesEnabled] = useState(true);
  const [games, setGames] = useState<GameRowView[]>([]);
  const [otherTables, setOtherTables] = useState<
    Array<{ tableId: string; tableNumber: string }>
  >([]);
  const [error, setError] = useState('');

  const [gameType, setGameType] = useState<GameType>('TIC_TAC_TOE');
  const [mode, setMode] = useState<'SAME_TABLE' | 'CROSS_TABLE'>('SAME_TABLE');
  const [invitedTableId, setInvitedTableId] = useState('');
  const [busy, setBusy] = useState(false);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/customer/games', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Join a table QR session to play games.');
        return;
      }
      setGamesEnabled(Boolean(json.gamesEnabled));
      setGames(json.games || []);
      setOtherTables(json.otherTables || []);
      if (json.otherTables?.[0]) {
        setInvitedTableId((prev) => prev || json.otherTables[0].tableId);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadWorkspace(), 0);
    return () => clearTimeout(t);
  }, [loadWorkspace]);

  const restaurantId = games[0]?.restaurantId;

  useRestaurantRealtime({
    channelName: `games-${restaurantId || 'table'}`,
    tables: ['games', 'game_moves', 'game_players'],
    filter: restaurantId ? `restaurant_id=eq.${restaurantId}` : undefined,
    enabled: Boolean(gamesEnabled && !error),
    pollIntervalMs: 3000,
    onChange: loadWorkspace,
  });

  const handleCreateGame = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/customer/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType,
          mode,
          invitedTableId: mode === 'CROSS_TABLE' ? invitedTableId : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ title: json.error || 'Could not start game', kind: 'error' });
        return;
      }
      toast({ title: 'Game invite created!', kind: 'success' });
      await loadWorkspace();
    } finally {
      setBusy(false);
    }
  };

  const handleRespond = async (gameId: string, action: 'ACCEPT' | 'DECLINE') => {
    const res = await fetch(`/api/customer/games/${gameId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast({ title: json.error || 'Action failed', kind: 'error' });
      return;
    }
    await loadWorkspace();
  };

  const handleMove = async (gameId: string, payload: Record<string, unknown>) => {
    const res = await fetch(`/api/customer/games/${gameId}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      toast({ title: json.error || 'Invalid move', kind: 'error' });
      if (res.status === 409) await loadWorkspace();
      return;
    }
    await loadWorkspace();
  };

  if (loading) return <Spinner label="Loading table arcade..." />;

  if (error) {
    return <EmptyState icon={<Gamepad2 className="h-8 w-8" />} title="Games unavailable" subtitle={error} />;
  }

  if (!gamesEnabled) {
    return (
      <EmptyState
        icon={<Gamepad2 className="h-8 w-8" />}
        title="Table mini-games are disabled"
        subtitle="This restaurant has turned off table games in settings."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-[#1f1b16]">Table mini-games</h1>
        <p className="text-xs text-[#5e554a]">
          Challenge your table or nearby active tables while the kitchen prepares your order
        </p>
      </div>

      <Card className="p-5">
        <form onSubmit={handleCreateGame} className="grid gap-3 sm:grid-cols-4 items-end">
          <Select
            label="Game"
            value={gameType}
            onChange={(e) => setGameType(e.target.value as GameType)}
          >
            <option value="TIC_TAC_TOE">Tic-Tac-Toe</option>
            <option value="CONNECT_FOUR">Connect Four</option>
            <option value="ROCK_PAPER_SCISSORS">Rock-Paper-Scissors</option>
            <option value="TRIVIA">Food Trivia (5 Qs)</option>
          </Select>

          <Select
            label="Mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'SAME_TABLE' | 'CROSS_TABLE')}
          >
            <option value="SAME_TABLE">Same table</option>
            <option value="CROSS_TABLE" disabled={otherTables.length === 0}>
              Cross-table ({otherTables.length} active)
            </option>
          </Select>

          {mode === 'CROSS_TABLE' ? (
            <Select
              label="Opponent table"
              value={invitedTableId}
              onChange={(e) => setInvitedTableId(e.target.value)}
            >
              {otherTables.map((t) => (
                <option key={t.tableId} value={t.tableId}>
                  Table {t.tableNumber}
                </option>
              ))}
            </Select>
          ) : (
            <div className="text-xs text-[#525252] pb-2">
              Another guest at your table scans or opens Games to accept.
            </div>
          )}

          <Button type="submit" loading={busy}>
            <Users className="h-4 w-4" strokeWidth={1.75} />
            Send invite
          </Button>
        </form>
      </Card>

      {games.length === 0 ? (
        <EmptyState
          title="No matches yet"
          subtitle="Start a match above to play Tic-Tac-Toe, Connect Four, RPS, or Trivia."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {games.map((g) => {
            const me = g.players.find((p) => p.isMe);
            const isMyTurn = Boolean(me && g.currentTurnPlayerId === me.id);
            const winner = g.players.find((p) => p.id === g.winnerPlayerId);

            return (
              <Card key={g.id} className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#171717]">
                      {g.gameType.replace(/_/g, ' ')}
                    </h2>
                    <p className="text-xs text-[#737373]">
                      {g.players.map((p) => `${p.displayName} (${p.symbolOrSlot})`).join(' vs ')}
                    </p>
                  </div>
                  <Badge
                    tone={
                      g.status === 'ACTIVE'
                        ? 'green'
                        : g.status === 'PENDING_INVITE'
                        ? 'amber'
                        : 'neutral'
                    }
                  >
                    {g.status.replace('_', ' ')}
                  </Badge>
                </div>

                {g.status === 'PENDING_INVITE' && !me && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void handleRespond(g.id, 'ACCEPT')}>
                      <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Accept match
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRespond(g.id, 'DECLINE')}
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Decline
                    </Button>
                  </div>
                )}

                {g.status === 'PENDING_INVITE' && me && (
                  <p className="text-xs text-[#525252]">Waiting for opponent to accept invite...</p>
                )}

                {(g.status === 'ACTIVE' || g.status === 'COMPLETED') && (
                  <div className="space-y-3">
                    {g.status === 'COMPLETED' ? (
                      <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                        <Trophy className="h-4 w-4" strokeWidth={1.75} />
                        {winner ? `Winner: ${winner.displayName}` : 'Match ended in a draw!'}
                      </div>
                    ) : (
                      g.currentTurnPlayerId && (
                        <p className="text-xs font-medium text-[#c2410c]">
                          {isMyTurn ? 'Your turn!' : "Opponent's turn..."}
                        </p>
                      )
                    )}

                    {g.gameType === 'TIC_TAC_TOE' && (
                      <div className="grid grid-cols-3 gap-2 max-w-[210px]">
                        {((g.state.board as Array<string | null>) || []).map((cell, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={g.status !== 'ACTIVE' || !isMyTurn || cell !== null}
                            onClick={() => void handleMove(g.id, { cell })}
                            className="h-16 rounded-xl border border-[#171717]/15 bg-[#fafafa] text-xl font-bold text-[#171717] hover:bg-orange-50 disabled:opacity-70"
                          >
                            {cell || ''}
                          </button>
                        ))}
                      </div>
                    )}

                    {g.gameType === 'CONNECT_FOUR' && (
                      <div className="space-y-2">
                        {g.status === 'ACTIVE' && isMyTurn && (
                          <div className="grid grid-cols-7 gap-1 max-w-[280px]">
                            {[0, 1, 2, 3, 4, 5, 6].map((col) => (
                              <button
                                key={col}
                                type="button"
                                onClick={() => void handleMove(g.id, { column: col })}
                                className="rounded bg-[#c2410c] py-1 text-[11px] font-semibold text-white hover:bg-[#9a3412]"
                              >
                                ↓
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="grid grid-cols-7 gap-1 rounded-xl bg-[#171717] p-2 max-w-[280px]">
                          {((g.state.board as Array<Array<string | null>>) || []).flatMap((row, r) =>
                            row.map((val, c) => (
                              <span
                                key={`${r}-${c}`}
                                className={`h-8 w-8 rounded-full ${
                                  val === 'R'
                                    ? 'bg-red-500'
                                    : val === 'Y'
                                    ? 'bg-amber-400'
                                    : 'bg-white/15'
                                }`}
                              />
                            ))
                          )}
                        </div>
                      </div>
                    )}

                    {g.gameType === 'ROCK_PAPER_SCISSORS' && (
                      <div className="space-y-2 text-xs">
                        <p className="text-[#525252]">
                          Round {String(g.state.round || 1)} of {String(g.state.maxRounds || 3)} ·
                          Scores: {g.players.map((p) => `${p.displayName} ${p.score}`).join(' – ')}
                        </p>
                        {g.status === 'ACTIVE' && me && (
                          <div className="flex gap-2">
                            {(['ROCK', 'PAPER', 'SCISSORS'] as const).map((choice) => (
                              <Button
                                key={choice}
                                size="sm"
                                variant="outline"
                                onClick={() => void handleMove(g.id, { choice })}
                              >
                                {choice}
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {g.gameType === 'TRIVIA' && (
                      <div className="space-y-3 text-xs">
                        <p className="font-medium text-[#525252]">
                          Scores: {g.players.map((p) => `${p.displayName} ${p.score}/5`).join(' · ')}
                        </p>
                        {(
                          (g.state.questions as Array<{
                            id: string;
                            prompt: string;
                            options: string[];
                          }>) || []
                        ).map((q) => {
                          const myAnswers =
                            ((g.state.answersByPlayer as Record<string, Record<string, number>>) ||
                              {})[me?.id || ''] || {};
                          const answered = myAnswers[q.id] !== undefined;
                          return (
                            <div
                              key={q.id}
                              className="rounded-lg border border-[#171717]/10 p-3 space-y-2"
                            >
                              <p className="font-medium text-[#171717]">{q.prompt}</p>
                              <div className="grid grid-cols-2 gap-1.5">
                                {q.options.map((opt, oIdx) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={answered || g.status !== 'ACTIVE'}
                                    onClick={() =>
                                      void handleMove(g.id, {
                                        questionId: q.id,
                                        optionIndex: oIdx,
                                      })
                                    }
                                    className={`rounded border px-2 py-1.5 text-left ${
                                      myAnswers[q.id] === oIdx
                                        ? 'border-[#c2410c] bg-orange-50 font-semibold'
                                        : 'border-[#171717]/12 bg-white'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
