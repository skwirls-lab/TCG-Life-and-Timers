/**
 * "Who's playing tonight?": the people who usually sit at this table, from saved profiles and the
 * games played on this device, and what each of them plays. Pure; `useRegulars` loads the data.
 *
 * A regular is a profile, or just a name from past games. Only profiles count towards the free
 * plan's limits, and nothing here creates one.
 */
import type { ArtRef, Preset } from "@/engine";
import { normalizeName } from "@/lib/db/db";
import { gameFamily, usesCommanders } from "@/lib/presets/family";
import type { Deck, PlayerProfile } from "@/lib/profiles/types";
import { isDefaultName } from "@/lib/records/identity";
import type { GameRecord, RecordPlayer } from "@/lib/records/types";
import {
  applyProfile,
  blankSeat,
  clampPlayers,
  isEmptySeat,
  updateSeat,
  withSeats,
  type SetupState,
} from "./setupModel";

export interface Regular {
  /** `p:<profile id>` or `n:<normalized name>`, as in history (HIST-033). */
  key: string;
  name: string;
  color: string;
  art?: ArtRef;
  profile?: PlayerProfile;
  games: number;
  lastAt: number;
}

const GUEST = /^guest( \d+)?$/;
/** More faces than this is a list to search, not a row to tap. */
export const MAX_REGULARS = 16;

/** The most frequent players first; profiles that haven't played yet come after them. */
export function regularsFrom(
  profiles: readonly PlayerProfile[],
  records: readonly GameRecord[],
): Regular[] {
  const byKey = new Map<string, Regular>();
  const byName = new Map<string, Regular>();
  for (const profile of profiles) {
    const r: Regular = {
      key: `p:${profile.id}`,
      name: profile.name,
      color: profile.color,
      ...(profile.art ? { art: profile.art } : {}),
      profile,
      games: 0,
      lastAt: profile.lastUsedAt ?? 0,
    };
    byKey.set(r.key, r);
    if (!byName.has(normalizeName(profile.name))) byName.set(normalizeName(profile.name), r);
  }
  for (const record of records) {
    for (const p of record.players) {
      const name = normalizeName(p.name);
      if (!name) continue;
      // Games under a deleted profile, or before there was one, count for the name.
      let r = byKey.get(p.identity) ?? byName.get(name);
      if (!r) {
        if (isDefaultName(p.name) || GUEST.test(name)) continue;
        r = { key: `n:${name}`, name: p.name, color: p.color, games: 0, lastAt: 0 };
        byKey.set(r.key, r);
        byName.set(name, r);
      }
      r.games += 1;
      if (record.endedAt > r.lastAt) {
        r.lastAt = record.endedAt;
        // The newest game decides how a name-only player is written and coloured.
        if (!r.profile) Object.assign(r, { name: p.name, color: p.color });
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.games - a.games || b.lastAt - a.lastAt || a.name.localeCompare(b.name))
    .slice(0, MAX_REGULARS);
}

/** Who a seat is, for looking things up in past games. */
export interface Who {
  profileId?: string;
  name: string;
}

function isWho(p: RecordPlayer, who: Who): boolean {
  if (who.profileId && (p.profileId === who.profileId || p.identity === `p:${who.profileId}`))
    return true;
  const name = normalizeName(who.name);
  // A game linked to somebody's profile is theirs, whatever the name says.
  return !p.profileId && name !== "" && p.identity === `n:${name}`;
}

/** Was this game the same kind of game (a house-rules copy of Commander is Commander)? */
function sameFamily(record: GameRecord, preset: Preset): boolean {
  if (record.presetId === preset.id) return true;
  const [primary] = gameFamily(preset).split("|");
  return (
    record.primaryCounterId === primary &&
    usesCommanders(preset) === record.players.some((p) => p.commanders.length > 0)
  );
}

export interface PlayedCommander {
  commanders: string[];
  games: number;
  lastAt: number;
}

const commanderKey = (list: readonly string[]) => list.map(normalizeName).sort().join("|");
/** "Commander 1": what the seat menu calls a commander nobody named. */
const NO_COMMANDER = /^commander \d+$/;

/** The commanders somebody played in this kind of game, newest first. */
export function commandersPlayed(
  who: Who,
  preset: Preset,
  records: readonly GameRecord[],
): PlayedCommander[] {
  if (!usesCommanders(preset) || isDefaultName(who.name)) return [];
  const out = new Map<string, PlayedCommander>();
  for (const record of records) {
    const p = sameFamily(record, preset) ? record.players.find((x) => isWho(x, who)) : undefined;
    const names = p?.commanders
      .map((c) => c.trim())
      .filter((c) => c && !NO_COMMANDER.test(normalizeName(c)));
    if (!names?.length) continue;
    const key = commanderKey(names);
    const seen = out.get(key);
    if (seen) {
      seen.games += 1;
      seen.lastAt = Math.max(seen.lastAt, record.endedAt);
    } else out.set(key, { commanders: names, games: 1, lastAt: record.endedAt });
  }
  return [...out.values()].sort((a, b) => b.lastAt - a.lastAt);
}

/** The deck that is this commander (or these partners). */
export function deckOf(commanders: readonly string[], decks: readonly Deck[]): Deck | undefined {
  const names = commanders.filter((c) => c.trim());
  if (!names.length) return undefined;
  const key = commanderKey(names);
  return (
    decks.find((d) => commanderKey(d.commanders) === key) ??
    decks.find((d) => normalizeName(d.commanders[0] ?? "") === normalizeName(names[0]!))
  );
}

/** From this many games on, a commander is worth a deck of its own. */
export const DECK_AFTER_GAMES = 2;

/** "Save as deck" is worth offering: a commander this player keeps coming back to. */
export function worthADeck(
  commanders: readonly string[],
  played: readonly PlayedCommander[],
  decks: readonly Deck[],
): boolean {
  const key = commanderKey(commanders.filter((c) => c.trim()));
  if (!key || deckOf(commanders, decks)) return false;
  return played.some((p) => commanderKey(p.commanders) === key && p.games >= DECK_AFTER_GAMES);
}

/**
 * What a regular brings to this kind of game: the deck of their last game (or the one loaded
 * last), else the commander they played last.
 *
 * @param decks the regular's decks that fit the game type, most recently used first.
 */
export function usualDeck(
  who: Who,
  preset: Preset,
  records: readonly GameRecord[],
  decks: readonly Deck[],
): { deck?: Deck; commanders?: string[] } {
  const newest = [...records]
    .filter((r) => sameFamily(r, preset))
    .sort((a, b) => b.endedAt - a.endedAt);
  for (const record of newest) {
    const p = record.players.find((x) => isWho(x, who));
    if (!p) continue;
    const deck = decks.find((d) => d.id === p.deckId) ?? deckOf(p.commanders, decks);
    if (deck) return { deck };
    const [last] = commandersPlayed(who, preset, [record]);
    if (last) return { commanders: last.commanders };
  }
  const loaded = decks.find((d) => d.lastUsedAt !== undefined);
  if (loaded) return { deck: loaded };
  // Never played or loaded: with a single deck there's no question which one it is.
  return decks.length === 1 ? { deck: decks[0]! } : {};
}

// ---------------------------------------------------------------------------------------------
// Seating
// ---------------------------------------------------------------------------------------------

/** The seat a regular has, or -1. */
export function seatOf(state: SetupState, r: Pick<Regular, "name" | "profile">): number {
  const name = normalizeName(r.name);
  return state.seats.findIndex((s) => normalizeName(s.name) === name);
}

const firstEmpty = (state: SetupState) => state.seats.findIndex(isEmptySeat);

/** Is there a seat for one more (an empty one, or room to add one)? */
export function hasRoom(state: SetupState, maxPlayers: number): boolean {
  return firstEmpty(state) >= 0 || state.seats.length < maxPlayers;
}

/** The next free seat, adding one when all are taken. Null when the table is full. */
function nextSeat(state: SetupState, maxPlayers: number): [SetupState, number] | null {
  const at = firstEmpty(state);
  if (at >= 0) return [state, at];
  if (state.seats.length >= maxPlayers) return null;
  const seat = blankSeat(state.seats.length, new Set(state.seats.map((s) => s.color)));
  return [withSeats(state, [...state.seats, seat]), state.seats.length];
}

/**
 * Give a seat its player's colour. Two people never share one (every new profile starts pink):
 * whoever sat down first keeps it, and an empty seat trades its colour away.
 */
function withColor(state: SetupState, at: number, own: string, wanted: string): SetupState {
  const other = state.seats.findIndex((s, i) => i !== at && s.color === wanted);
  const taken = other >= 0 && !isEmptySeat(state.seats[other]!);
  const next = updateSeat(state, at, { color: taken ? own : wanted });
  return taken || other < 0 ? next : updateSeat(next, other, { color: own });
}

/** Sit a regular down in the next free seat (seating order = the order they were tapped). */
export function seatRegular(
  state: SetupState,
  preset: Preset,
  r: Regular,
  usual: { deck?: Deck; commanders?: string[] },
  maxPlayers: number,
): SetupState {
  const found = nextSeat(state, Math.min(maxPlayers, preset.maxPlayers));
  if (!found) return state;
  const [room, at] = found;
  const sel = r.profile && { profile: r.profile, ...(usual.deck ? { deck: usual.deck } : {}) };
  const seated = sel ? applyProfile(room, at, sel, preset) : updateSeat(room, at, { name: r.name });
  const next = withColor(seated, at, room.seats[at]!.color, r.color);
  return usual.commanders && !usual.deck
    ? updateSeat(next, at, { commanders: [...usual.commanders] })
    : next;
}

/** A player without a name to remember: "Guest", "Guest 2"… */
export function seatGuest(
  state: SetupState,
  preset: Preset,
  guestName: string,
  maxPlayers: number,
): SetupState {
  const found = nextSeat(state, Math.min(maxPlayers, preset.maxPlayers));
  if (!found) return state;
  const [next, at] = found;
  const names = new Set(next.seats.map((s) => normalizeName(s.name)));
  let name = guestName;
  for (let n = 2; names.has(normalizeName(name)); n++) name = `${guestName} ${n}`;
  return updateSeat(next, at, { name });
}

/**
 * Someone gets up: the others move up, and their seat is free again (or gone, when it was only
 * added for them).
 */
export function clearSeat(state: SetupState, preset: Preset, index: number): SetupState {
  if (!state.seats[index]) return state;
  const rest = state.seats.filter((_, i) => i !== index);
  if (state.seats.length > clampPlayers(preset, state.tableSize)) return withSeats(state, rest);
  return withSeats(state, [...rest, blankSeat(rest.length, new Set(rest.map((s) => s.color)))]);
}

/** How many of the seats have somebody in them. */
export function seatedCount(state: SetupState): number {
  return state.seats.filter((s) => !isEmptySeat(s)).length;
}

/** "Just these": take the empty seats away (never below the game type's minimum). */
export function dropEmptySeats(state: SetupState, preset: Preset): SetupState {
  const seated = state.seats.filter((s) => !isEmptySeat(s));
  const size = clampPlayers(preset, seated.length);
  const empty = state.seats.filter(isEmptySeat).slice(0, size - seated.length);
  return { ...withSeats(state, [...seated, ...empty]), tableSize: size };
}
