/**
 * The seats of a record are what syncs (D-013) and what "Edit game" corrects, so on every device
 * they decide who played, with which deck, and how it ended. Pure; no snapshot needed.
 */
import { identityOf } from "./identity";
import type { GameRecord, RecordOutcome, RecordPlayer, RecordSeat } from "./types";

/** Field limits of a synced seat (firestore.rules, src/lib/firebase/docs.ts). */
export const SEAT_NAME_MAX = 40;
export const DECK_NAME_MAX = 60;

/** The D-013 seats array derived from the players. */
export function syncSeats(players: readonly RecordPlayer[]): RecordSeat[] {
  return players.map((p) => {
    const s: RecordSeat = { name: p.name.slice(0, SEAT_NAME_MAX), winner: p.winner };
    if (p.profileId) s.profileId = p.profileId;
    if (p.deckId) s.deckId = p.deckId;
    if (p.deckName) s.deckName = p.deckName.slice(0, DECK_NAME_MAX);
    if (p.place !== undefined) s.place = p.place;
    return s;
  });
}

/** The sync fields have no outcome: without a winner, a shared first place means a draw. */
export function outcomeOf(seats: readonly RecordSeat[]): RecordOutcome {
  if (seats.some((s) => s.winner)) return "win";
  return seats.filter((s) => s.place === 1).length > 1 ? "draw" : "none";
}

/** Bring the players in line with `seats`. Unchanged when they don't describe the same table. */
export function withSeats<T extends GameRecord>(r: T, seats: readonly RecordSeat[]): T {
  if (r.players.length !== seats.length) return r;
  const players = r.players.map((p, i) => {
    const s = seats[i]!;
    const { profileId: _p, deckId: _d, deckName: _n, place: _pl, ...rest } = p;
    // Longer names are cut for the cloud: that is no other name.
    const name = p.name.slice(0, SEAT_NAME_MAX) === s.name ? p.name : s.name;
    const deckName = p.deckName?.slice(0, DECK_NAME_MAX) === s.deckName ? p.deckName : s.deckName;
    const q: RecordPlayer = { ...rest, name, winner: s.winner };
    if (s.profileId) q.profileId = s.profileId;
    if (s.deckId) q.deckId = s.deckId;
    if (deckName) q.deckName = deckName;
    if (s.place !== undefined) q.place = s.place;
    if (s.winner) delete q.eliminatedOrder;
    if (s.profileId !== p.profileId || name !== p.name) q.identity = identityOf(q);
    return q;
  });
  return {
    ...r,
    players,
    seats: [...seats],
    winners: players.filter((p) => p.winner).map((p) => p.seatId),
    outcome: outcomeOf(seats),
  };
}
