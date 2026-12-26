-- The service validates a move against the game row it read, then calls this RPC. The
-- version tells the RPC, under the row lock, whether that row is still the current one.
ALTER TABLE public.games
  ADD COLUMN IF NOT EXISTS state_version INT NOT NULL DEFAULT 0;

-- Dropped, not overloaded, so no caller can submit a move without a version.
DROP FUNCTION IF EXISTS public.rpc_submit_game_move(UUID, UUID, UUID, JSONB, JSONB, UUID, BOOLEAN, UUID, JSONB);

CREATE OR REPLACE FUNCTION public.rpc_submit_game_move(
  p_restaurant_id UUID,
  p_game_id UUID,
  p_player_id UUID,
  p_expected_version INT,
  p_move_payload JSONB,
  p_next_state JSONB,
  p_next_turn_player_id UUID,
  p_completed BOOLEAN,
  p_winner_player_id UUID,
  p_player_scores JSONB DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_game public.games%ROWTYPE;
  v_next_move_num INT;
  v_score_entry RECORD;
  v_updated public.games%ROWTYPE;
BEGIN
  SELECT * INTO v_game
  FROM public.games
  WHERE id = p_game_id AND restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESTRO_ERR:404:Game not found.' USING ERRCODE = 'P0001';
  END IF;
  IF v_game.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'RESTRO_ERR:409:Game is not active.' USING ERRCODE = 'P0001';
  END IF;
  -- IS DISTINCT FROM also rejects a NULL version.
  IF v_game.state_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'RESTRO_ERR:409:The game has changed. Check the latest state and try again.' USING ERRCODE = 'P0001';
  END IF;
  -- Rock-paper-scissors and trivia have no turn order, so their turn player is NULL.
  IF v_game.current_turn_player_id <> p_player_id THEN
    RAISE EXCEPTION 'RESTRO_ERR:409:Wait for your turn.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(MAX(move_number), 0) + 1 INTO v_next_move_num
  FROM public.game_moves
  WHERE game_id = v_game.id;

  INSERT INTO public.game_moves (
    restaurant_id, game_id, player_id, move_number, move_payload
  ) VALUES (
    p_restaurant_id, v_game.id, p_player_id, v_next_move_num, COALESCE(p_move_payload, '{}'::jsonb)
  );

  IF p_player_scores IS NOT NULL THEN
    FOR v_score_entry IN SELECT key, value FROM jsonb_each_text(p_player_scores)
    LOOP
      UPDATE public.game_players
      SET score = (v_score_entry.value)::int
      WHERE id = (v_score_entry.key)::uuid AND game_id = v_game.id;
    END LOOP;
  END IF;

  UPDATE public.games
  SET state = COALESCE(p_next_state, '{}'::jsonb),
      state_version = state_version + 1,
      current_turn_player_id = p_next_turn_player_id,
      status = CASE WHEN p_completed THEN 'COMPLETED'::game_status ELSE 'ACTIVE'::game_status END,
      winner_player_id = p_winner_player_id,
      updated_at = NOW()
  WHERE id = v_game.id
  RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_submit_game_move(UUID, UUID, UUID, INT, JSONB, JSONB, UUID, BOOLEAN, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_game_move(UUID, UUID, UUID, INT, JSONB, JSONB, UUID, BOOLEAN, UUID, JSONB) TO service_role;
