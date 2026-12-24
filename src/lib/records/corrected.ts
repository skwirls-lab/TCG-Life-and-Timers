/**
 * The stored snapshot of a past game shows the table as it was typed in during the game. After
 * "Edit game" the players in the record are the right ones: use them for the event log and for a
 * rematch too.
 */
import type { Game } from "@/engine";
import type { GameRecord } from "./types";

export function correctedGame(game: Game, r: GameRecord): Game {
  if (!r.edited) return game;
  const players = new Map(r.players.map((p) => [p.seatId, p]));
  return {
    ...game,
    seats: game.seats.map((seat) => {
      const p = players.get(seat.id);
      if (!p) return seat;
      const { profileId: _p, deckId: _d, deckName: _n, ...rest } = seat;
      // The record keeps no empty slots; a partner's place matters to the log's damage entries.
      const same = p.commanders.join("\n") === seat.commanders.filter(Boolean).join("\n");
      return {
        ...rest,
        name: p.name,
        commanders: same ? seat.commanders : p.commanders,
        ...(p.profileId ? { profileId: p.profileId } : {}),
        ...(p.deckId ? { deckId: p.deckId } : {}),
        ...(p.deckName ? { deckName: p.deckName } : {}),
      };
    }),
  };
}
