"use client";
/** Board-level game commands that aren't single engine actions. */
import { undoStep, type Game, type NewGameConfig, type SeatId, type SeatInput } from "@/engine";
import { requestReset } from "@/features/history-past/whoWon";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/table";
import { useGameStore, type ActionInput } from "@/state/gameStore";

/** Seats carried into a new game by index (names, art, colours, commanders, profiles). */
export function carrySeats(game: Game, players: number): SeatInput[] {
  return game.seats.slice(0, players).map((s) => {
    const seat: SeatInput = {
      id: s.id,
      name: s.name,
      color: s.color,
      commanders: s.commanders,
      contrast: s.contrast,
    };
    if (s.art) seat.art = s.art;
    if (s.profileId !== undefined) seat.profileId = s.profileId;
    if (s.deckId !== undefined) seat.deckId = s.deckId;
    if (s.deckName !== undefined) seat.deckName = s.deckName;
    return seat;
  });
}

/** Same preset/options as `game`, with a new player count (SET-011: callers confirm first). */
export function configWithPlayers(game: Game, players: number, layoutId?: string): NewGameConfig {
  return {
    preset: game.preset,
    players,
    seats: carrySeats(game, players),
    ...(layoutId !== undefined ? { layoutId } : {}),
    options: game.options,
    timer: game.timer.config,
    startOverrides: game.startOverrides,
    thresholdOverrides: game.thresholdOverrides,
    enabledCounters: game.enabledCounters,
  };
}

/** New game with another player count; the current one goes through Who won? (HIST-031). */
export function changePlayerCount(players: number, layoutId?: string): void {
  const game = useGameStore.getState().session?.game;
  if (!game) return;
  void requestReset({
    game,
    proceed: () => useGameStore.getState().newGame(configWithPlayers(game, players, layoutId)),
  });
}

/** Run a change of the table; how to word it and take it back, or null when nothing happened. */
function tableChange(
  action: Extract<ActionInput, { type: "SEAT_ADD" | "SEAT_REMOVE" }>,
  message: (before: Game, after: Game) => string,
): { message: string; undo: () => void } | null {
  const store = useGameStore.getState();
  const before = store.session?.game;
  if (!before) return null;
  store.dispatch(action);
  const after = useGameStore.getState().session?.game;
  if (!after || after === before) return null;
  const kind = action.type === "SEAT_ADD" ? "seatAdd" : "seatRemove";
  const event = after.log.slice(before.log.length).find((e) => e.kind === kind);
  return {
    message: message(before, after),
    undo: () => {
      const { session, dispatch } = useGameStore.getState();
      if (!session) return;
      // Still the newest step: a plain undo, so nothing else goes with it.
      if (!event || undoStep(session)?.event?.id === event.id) dispatch({ type: "UNDO" });
      else dispatch({ type: "UNDO_TO", eventId: event.id });
    },
  };
}

/** LAY-009: somebody joins the running game, in the last place around the table. */
export function addPlayer() {
  return tableChange({ type: "SEAT_ADD" }, (_, after) =>
    t("board.players.joined", { name: after.seats.at(-1)?.name ?? "" }),
  );
}

/** LAY-009: somebody leaves the running game (the UI confirms first). */
export function removePlayer(seatId: SeatId) {
  return tableChange({ type: "SEAT_REMOVE", seatId }, (before) =>
    t("board.players.left", { name: before.seats.find((s) => s.id === seatId)?.name ?? "" }),
  );
}

/** LAY-003: switch the layout variant without resetting (engine SET_LAYOUT; sticky, no undo step). */
export function setLayoutVariant(layoutId: string): void {
  useGameStore.getState().dispatch({ type: "SET_LAYOUT", layoutId });
}
