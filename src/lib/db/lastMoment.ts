/**
 * Last-moment record (ARCH-006, PRD Scenario 5): a synchronous copy of the running game in
 * localStorage, written when the page is hidden or closed. An IndexedDB write started at that
 * moment may never finish, so without it a reload could lose the last tap.
 *
 * One record per device, with the time of its state: it only counts while it is at least as new as
 * the stored game (`isNewer`), so a leftover is ignored. A long game that doesn't fit is written
 * with the end of its log only; the stored game supplies the rest.
 */
import type { Game } from "@/engine";
import type { StoredGame } from "./db";

export const LAST_MOMENT_KEY = "tcg.lastMoment.v1";
/** Largest record in characters (browsers allow about 5 million per site). */
export const LAST_MOMENT_MAX_CHARS = 1_000_000;
/** Log entries kept when the whole game is too large. */
export const LAST_MOMENT_TAIL = 100;

export interface LastMoment {
  /** Time of the state (compared with `StoredGame.changedAt`). */
  at: number;
  /** Not validated yet (see `parseStoredGame`). */
  game: { id: string; log: { id: string }[] } & Record<string, unknown>;
  /** Log entries left out at the start, and the id of the last one of them. */
  cut?: { count: number; lastId: string };
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // storage blocked
  }
}

/** Write the record (synchronously). Returns false when it could not be stored. */
export function writeLastMoment(
  game: Game,
  at: number,
  store: Store | null = browserStore(),
): boolean {
  if (!store) return false;
  const put = (record: unknown): boolean => {
    try {
      const text = JSON.stringify(record);
      if (text.length > LAST_MOMENT_MAX_CHARS) return false;
      store.setItem(LAST_MOMENT_KEY, text);
      return true;
    } catch {
      return false; // quota or private mode
    }
  };
  if (put({ at, game })) return true;
  const count = game.log.length - LAST_MOMENT_TAIL;
  if (count > 0) {
    const cut = { count, lastId: game.log[count - 1]!.id };
    if (put({ at, game: { ...game, log: game.log.slice(count) }, cut })) return true;
  }
  clearLastMoment(undefined, store); // never leave an older one behind
  return false;
}

export function readLastMoment(store: Store | null = browserStore()): LastMoment | null {
  try {
    const raw: unknown = JSON.parse(store?.getItem(LAST_MOMENT_KEY) ?? "null");
    if (typeof raw !== "object" || raw === null) return null;
    const m = raw as LastMoment;
    return typeof m.at === "number" && typeof m.game?.id === "string" && Array.isArray(m.game.log)
      ? m
      : null;
  } catch {
    return null;
  }
}

/** Remove the record; with `upTo` only when it is not newer than that (it has been saved since). */
export function clearLastMoment(upTo?: number, store: Store | null = browserStore()): void {
  try {
    if (upTo !== undefined && (readLastMoment(store)?.at ?? 0) > upTo) return;
    store?.removeItem(LAST_MOMENT_KEY);
  } catch {
    // storage blocked: nothing was written either
  }
}

/** When a stored game last changed (rows from before `changedAt`: its last event). */
export const changedAtOf = (row: Pick<StoredGame, "changedAt" | "updatedAt">): number =>
  row.changedAt ?? row.updatedAt;

/**
 * The record's game, when it should replace the stored one: the same game in a state at least as
 * new, or a newer game that never reached the database. Null otherwise.
 */
export function newerGame(
  m: LastMoment | null,
  row: StoredGame | undefined,
): LastMoment["game"] | null {
  if (!m) return null;
  if (!row) return m.cut ? null : m.game;
  if (m.at < changedAtOf(row)) return null;
  if (m.game.id !== row.id) {
    const newer = Number(m.game.createdAt) > row.game.createdAt;
    return newer && !m.cut ? m.game : null;
  }
  if (!m.cut) return m.game;
  const { count, lastId } = m.cut;
  if (row.game.log[count - 1]?.id !== lastId) return null;
  return { ...m.game, log: [...row.game.log.slice(0, count), ...m.game.log] };
}
