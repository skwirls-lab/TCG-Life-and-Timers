/**
 * "Edit game" (HIST-035): who sat where, what they played and who won, as the sheet edits it.
 * Pure; `buildEdit` turns it into the change `updateRecord` applies.
 */
import { normalizeName } from "@/lib/db/db";
import type { GameRecord, RecordEdit } from "@/lib/records";

export interface EditSeat {
  seatId: string;
  color: string;
  name: string;
  /** The profile the game counts for; without one it counts for the name. */
  profileId?: string;
  deckId?: string;
  deckName: string;
  commanders: string[];
}

/** A seat id, "draw", "none", or "same": the winners as they are (more than one). */
export type EditResult = string;

export function editSeats(r: GameRecord): EditSeat[] {
  return r.players.map((p) => ({
    seatId: p.seatId,
    color: p.color,
    name: p.name,
    ...(p.profileId ? { profileId: p.profileId } : {}),
    ...(p.deckId ? { deckId: p.deckId } : {}),
    deckName: p.deckName ?? "",
    commanders: p.commanders,
  }));
}

export function editResult(r: GameRecord): EditResult {
  if (r.winners.length > 1) return "same";
  return r.winners[0] ?? (r.outcome === "draw" ? "draw" : "none");
}

export interface Person {
  name: string;
  profileId?: string;
}

export function samePerson(a: Person, b: Person): boolean {
  if (a.profileId || b.profileId) return a.profileId === b.profileId;
  return normalizeName(a.name) === normalizeName(b.name);
}

const replaced = (seats: readonly EditSeat[], i: number, seat: EditSeat) =>
  seats.map((s, j) => (j === i ? seat : s));

/** Somebody else's deck doesn't come along; its name and the commander are what was played. */
function withPerson({ profileId: _p, deckId: _d, ...seat }: EditSeat, who: Person): EditSeat {
  return { ...seat, name: who.name, ...(who.profileId ? { profileId: who.profileId } : {}) };
}

/**
 * Put a person in a seat. Someone who is at another seat already trades places: people and what
 * they played move, the seats keep their life totals and results.
 */
export function pickPerson(seats: readonly EditSeat[], i: number, who: Person): EditSeat[] {
  const here = seats[i]!;
  if (samePerson(here, who)) return replaced(seats, i, { ...here, name: who.name });
  const j = seats.findIndex((s) => samePerson(s, who));
  if (j < 0) return replaced(seats, i, withPerson(here, who));
  const there = seats[j]!;
  const move = (to: EditSeat, from: EditSeat): EditSeat => ({
    ...from,
    seatId: to.seatId,
    color: to.color,
  });
  return replaced(replaced(seats, i, move(here, there)), j, move(there, here));
}

/** Type another name: another person, linked to `profileId` when a profile has that name. */
export function typeName(
  seats: readonly EditSeat[],
  i: number,
  name: string,
  profileId: string | undefined,
): EditSeat[] {
  const here = seats[i]!;
  const who = { name, ...(profileId ? { profileId } : {}) };
  return replaced(
    seats,
    i,
    here.profileId === profileId ? { ...here, name } : withPerson(here, who),
  );
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The change to store, or null when nothing changed. */
export function buildEdit(
  r: GameRecord,
  seats: readonly EditSeat[],
  result: EditResult,
): RecordEdit | null {
  const edit: Required<Pick<RecordEdit, "names" | "profiles" | "decks" | "commanders">> = {
    names: {},
    profiles: {},
    decks: {},
    commanders: {},
  };
  const before = editSeats(r);
  seats.forEach((s, i) => {
    const old = before[i]!;
    const name = s.name.trim() || old.name;
    const deckName = s.deckName.trim();
    const commanders = s.commanders.map((c) => c.trim()).filter(Boolean);
    if (name !== old.name || s.profileId !== old.profileId) {
      edit.names[s.seatId] = name;
      edit.profiles[s.seatId] = s.profileId ?? null;
    }
    // With the person, so their deck is what is stored (another name alone drops the deck link).
    if (s.seatId in edit.names || s.deckId !== old.deckId || deckName !== old.deckName) {
      edit.decks[s.seatId] = {
        ...(s.deckId ? { deckId: s.deckId } : {}),
        ...(deckName ? { deckName } : {}),
      };
    }
    if (!sameList(commanders, old.commanders)) edit.commanders[s.seatId] = commanders;
  });
  const out: RecordEdit = Object.fromEntries(
    Object.entries(edit).filter(([, v]) => Object.keys(v).length > 0),
  );
  if (result !== editResult(r)) {
    out.winners = result === "draw" || result === "none" ? [] : [result];
    if (result === "draw" || result === "none") out.outcome = result;
  }
  return Object.keys(out).length > 0 ? out : null;
}
