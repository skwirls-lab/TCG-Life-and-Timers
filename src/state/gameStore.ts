"use client";
/**
 * Game store (T1.5): a Zustand store wrapping the pure engine session reducer.
 *
 * - `dispatch(action)` injects `now` (Date.now) and the RNG (cryptoRng) — tests swap both with
 *   `configureGameStore({ now, rng, db })`.
 * - Autosave (ARCH-006): every committed change is saved to IndexedDB, debounced 250 ms, and
 *   flushed on `visibilitychange` (hidden) / `pagehide`. That last save may not finish when the
 *   page is closing, so the state is also written to localStorage right then (lastMoment.ts), with
 *   running clocks paused at that moment when "Pause when app is in background" is on: a reload
 *   brings the game back paused, with the last tap and without charging the time away.
 * - Keeps `useActiveGameFlag` in sync (PWA-004).
 * - Multi-tab guard (B-2): the board (/play) and a new game claim the game and announce it to
 *   other tabs (tabGuard). Every other page only reads it: `resume()` claims nothing, and its copy
 *   is refreshed when the page is shown again or the board in another tab announces itself. A
 *   change made there (a game setting, an undo in the history) is applied to the newest stored
 *   state, and claims the game. A tab whose game was taken over becomes `staleTab`, stops
 *   autosaving and offers "Use here", which keeps whichever copy changed last. Saves never delete
 *   another tab's game.
 * - Seat-scoped hooks (`useSeat`, `useGameValue`) compare selector output shallowly so a change on
 *   seat A doesn't re-render seat B (PERF-002).
 */
import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  canRedo,
  canUndo,
  createGame,
  createSession,
  cryptoRng,
  reduce,
  reduceSession,
  redoStep,
  undoStep,
  type Game,
  type GameAction,
  type GameSession,
  type HistoryStep,
  type NewGameConfig,
  type Rng,
  type Seat,
  type SeatId,
} from "@/engine";
import { useActiveGameFlag } from "@/lib/app/activeGame";
import {
  clearActive,
  clearLastMoment,
  getDb,
  loadLatest,
  saveActive,
  writeLastMoment,
  type TcgDb,
} from "@/lib/db";
import { createTabGuard, type ChannelLike, type TabGuard } from "@/lib/db/tabGuard";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A GameAction without `now` (the store injects it). */
export type ActionInput = DistributiveOmit<GameAction, "now">;

export interface GameStoreState {
  session: GameSession | null;
  /** 'loading' while resume() reads IndexedDB. */
  loadState: "idle" | "loading" | "loaded";
  /** Set when the stored game was corrupt and was backed up (show a notice). */
  notice: "corrupt" | null;
  /** B-2: another tab took over the active game; this tab no longer autosaves. */
  staleTab: boolean;
  /**
   * B-2 "Use here": take the active game over in this tab, in its newest state — this tab's copy
   * or the stored one, whichever changed last.
   */
  takeOverHere: () => Promise<boolean>;
  /** The board opens (/play): load the game if needed and claim it. True when there is a game. */
  enterPlay: () => Promise<boolean>;
  dispatch: (action: ActionInput) => void;
  newGame: (config: NewGameConfig) => Game;
  /**
   * Load the active game from IndexedDB, without claiming it (see `enterPlay`). Resolves true when
   * a game was restored.
   */
  resume: () => Promise<boolean>;
  /** Drop the active game (memory + IndexedDB). */
  clear: () => Promise<void>;
  dismissNotice: () => void;
}

interface StoreEnv {
  now: () => number;
  rng: Rng;
  db: () => TcgDb;
  autosaveMs: number;
  /** Cross-tab channel (B-2); null disables the guard. Default: BroadcastChannel in browsers. */
  channel: () => ChannelLike | null;
}

const isVitest = () =>
  typeof process !== "undefined" && typeof process.env === "object" && !!process.env.VITEST;

const defaultChannel = (): ChannelLike | null =>
  typeof window === "undefined" || typeof BroadcastChannel === "undefined" || isVitest()
    ? null
    : (new BroadcastChannel("tcg-life-active") as unknown as ChannelLike);

const defaultEnv = (): StoreEnv => ({
  now: () => Date.now(),
  rng: cryptoRng(),
  db: getDb,
  autosaveMs: 250,
  channel: defaultChannel,
});

let env: StoreEnv = defaultEnv();
let guard: TabGuard | null = null;
/** The next save takes over the shared active-game pointer (a new game in this tab). */
let takeOverNext = false;
/** This tab plays the game (the board, or a change made here): it may save. */
let claimed = false;
/** Changes made in a tab that only reads the game, until `claimWithChanges` has applied them. */
let unclaimed: GameAction[] = [];
/** When the game in memory last changed (0 = as loaded). */
let changedAt = 0;
/** The same for the stored copy this tab loaded. */
let loadedAt = 0;

/** Announce that this tab plays `gameId` from now on. */
function claim(gameId: string): void {
  claimed = true;
  unclaimed = [];
  tabGuard().claim(gameId);
}

function tabGuard(): TabGuard {
  guard ??= createTabGuard({
    channel: env.channel,
    onStale: () => {
      if (!useGameStore.getState().session) return;
      if (!claimed) {
        void refreshCopy();
        return;
      }
      cancelPendingSave();
      claimed = false;
      useGameStore.setState({ staleTab: true });
    },
  });
  return guard;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  session: null,
  loadState: "idle",
  notice: null,
  staleTab: false,
  dispatch: (action) => {
    const s = get().session;
    if (!s) return;
    const full = { ...action, now: env.now() } as GameAction;
    const next = reduceSession(s, full, { rng: env.rng });
    if (next === s) return;
    changedAt = env.now();
    if (!claimed && !get().staleTab) unclaimed.push(full);
    set({ session: next });
  },
  newGame: (config) => {
    startAutosave();
    const game = createGame(config, env.rng, env.now());
    takeOverNext = true;
    changedAt = env.now();
    claim(game.id);
    set({ session: createSession(game), loadState: "loaded", staleTab: false });
    return game;
  },
  resume: async () => {
    startAutosave();
    if (get().staleTab) cancelPendingSave();
    else await flushAutosave();
    set({ loadState: "loading" });
    const r = await loadLatest(env.db(), env.now());
    if (r.session?.game.id !== get().session?.game.id) claimed = false;
    unclaimed = [];
    takeOverNext = false;
    loadedAt = r.changedAt;
    changedAt = 0;
    lastSaved = r.recovered ? null : (r.session?.game ?? null);
    durable = lastSaved;
    dropOther(r.session);
    set({
      session: r.session,
      loadState: "loaded",
      staleTab: false,
      notice: r.corrupt ? "corrupt" : get().notice,
    });
    return r.session !== null;
  },
  takeOverHere: async () => {
    startAutosave();
    cancelPendingSave();
    if (unclaimed.length > 0 && !get().staleTab) {
      await claimWithChanges();
      if (claimed) return true;
    }
    if (!get().session) set({ loadState: "loading" });
    const r = await loadLatest(env.db(), env.now());
    // Read after loading: this tab may have been tapped in the meantime.
    const mine = get().session;
    const newer =
      mine !== null &&
      changedAt > r.changedAt &&
      (r.session === null || r.session.game.id === mine.game.id);
    const session = newer ? mine : r.session;
    if (!newer) {
      loadedAt = r.changedAt;
      changedAt = r.recovered ? r.changedAt : 0;
    }
    lastSaved = newer || r.recovered ? null : (session?.game ?? null);
    durable = lastSaved;
    takeOverNext = newer;
    if (session) claim(session.game.id);
    dropOther(session);
    set({
      session,
      loadState: "loaded",
      staleTab: false,
      notice: r.corrupt && !newer ? "corrupt" : get().notice,
    });
    // Not in the database yet: store it now.
    if (session && lastSaved === null) await save(session);
    return session !== null;
  },
  enterPlay: async () => {
    const { session, staleTab } = get();
    if (session && claimed && !staleTab) return true;
    try {
      return await get().takeOverHere();
    } catch (e) {
      // The database can't be read (private browsing, full disk): play on with the copy we have.
      const mine = get().session;
      if (!mine) throw e;
      claim(mine.game.id);
      set({ loadState: "loaded", staleTab: false });
      return true;
    }
  },
  clear: async () => {
    cancelPendingSave();
    claimed = false;
    unclaimed = [];
    clearLastMoment();
    set({ session: null });
    await clearActive(env.db());
  },
  dismissNotice: () => set({ notice: null }),
}));

// ---------------------------------------------------------------------------------------------
// Active-game flag + autosave
// ---------------------------------------------------------------------------------------------

/** inProgress = running, or ready with activity (PWA-004). */
export function isInProgress(game: Game | undefined): boolean {
  if (!game) return false;
  if (game.status === "running" || game.status === "paused") return true;
  return game.status === "ready" && game.activity.changes > 0;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: GameSession | null = null;
let unsubscribe: (() => void) | null = null;
/** The last state handed to a save… */
let lastSaved: Game | null = null;
/** …and the last one known to be in the database. */
let durable: Game | null = null;

function cancelPendingSave() {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
}

async function save(session: GameSession) {
  if (session.game === lastSaved) return;
  // B-2: a stale tab never writes (the other tab owns the newer state).
  if (useGameStore.getState().staleTab) return;
  if (!claimed) {
    if (unclaimed.length > 0) await claimWithChanges();
    return;
  }
  lastSaved = session.game;
  const takeOver = takeOverNext;
  const at = changedAt || undefined;
  try {
    const r = await saveActive(session, env.db(), { takeOver, changedAt: at });
    if (takeOver) takeOverNext = false;
    if (r === "conflict") {
      claimed = false;
      useGameStore.setState({ staleTab: true });
    } else {
      durable = session.game;
      if (at !== undefined) clearLastMoment(at);
    }
  } catch (e) {
    lastSaved = null;
    console.warn("[gameStore] autosave failed", e);
  }
}

/**
 * A page that only reads the game changed it (a game setting, an undo in the history): apply the
 * change to the newest stored state — the board in another tab may have moved on — claim and save.
 */
async function claimWithChanges(): Promise<void> {
  const r = await loadLatest(env.db(), env.now());
  const { session: mine, staleTab } = useGameStore.getState();
  if (!mine || staleTab || claimed) return;
  if (r.session && r.session.game.id !== mine.game.id) {
    // Another tab started a new game: the change was for one that is over.
    unclaimed = [];
    await refreshCopy();
    return;
  }
  let session = mine;
  if (r.session && r.changedAt > loadedAt) {
    session = unclaimed.reduce((s, a) => reduceSession(s, a, { rng: env.rng }), r.session);
  }
  claim(session.game.id);
  if (session !== mine) useGameStore.setState({ session });
  await save(session);
}

/**
 * Another tab started a different game: let go of the old one before showing `next`. Going straight
 * from one game to the other means "replaced here" to the record keeper, which would save the old
 * game again over the result the other tab recorded.
 */
function dropOther(next: GameSession | null): void {
  const { session } = useGameStore.getState();
  if (session && next && session.game.id !== next.game.id) useGameStore.setState({ session: null });
}

/** A page that only reads the game: show the newest stored state. */
async function refreshCopy(): Promise<void> {
  const r = await loadLatest(env.db(), env.now()).catch(() => null);
  const { session, staleTab } = useGameStore.getState();
  if (!r?.session || !session || claimed || staleTab || unclaimed.length > 0) return;
  if (r.session.game.id === session.game.id && r.changedAt <= loadedAt) return;
  loadedAt = r.changedAt;
  lastSaved = r.session.game;
  durable = r.recovered ? null : lastSaved;
  dropOther(r.session);
  useGameStore.setState({ session: r.session });
}

/** Save any pending change now (visibilitychange/pagehide, tests). */
export async function flushAutosave(): Promise<void> {
  const s = pending;
  cancelPendingSave();
  if (s) await save(s);
}

/**
 * The page is being hidden or closed: write the state synchronously. With auto-pause on, running
 * clocks are stored paused as of now, so the time away is never charged.
 */
function rememberLastMoment(): void {
  const { session, staleTab } = useGameStore.getState();
  if (!session || !claimed || staleTab) return;
  let { game } = session;
  if (game === durable && game.timer.status !== "running") return;
  const now = env.now();
  if (game.timer.config.autoPauseBackground) {
    game = reduce(game, { type: "TIMER_PAUSE", reason: "background", now }, { rng: env.rng });
  }
  writeLastMoment(game, now);
}

function onVisibility() {
  if (document.visibilityState === "hidden") {
    rememberLastMoment();
    void flushAutosave();
  } else if (!claimed) void refreshCopy();
}

function onPageHide() {
  rememberLastMoment();
  void flushAutosave();
}

/** Start the persistence subscription (idempotent). Returns a stop function. */
export function startAutosave(): () => void {
  if (unsubscribe) return stopAutosave;
  const unsub = useGameStore.subscribe((state, prev) => {
    const game = state.session?.game;
    if (game === prev.session?.game) return;
    useActiveGameFlag.getState().setInProgress(isInProgress(game));
    if (!state.session) return;
    pending = state.session;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flushAutosave(), env.autosaveMs);
  });
  if (typeof window !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
  }
  unsubscribe = () => {
    unsub();
    if (typeof window !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    }
  };
  return stopAutosave;
}

export function stopAutosave(): void {
  unsubscribe?.();
  unsubscribe = null;
  cancelPendingSave();
  guard?.close();
  guard = null;
}

/** Test hook: inject clock / rng / db / debounce. Call with no args to restore defaults. */
export function configureGameStore(overrides?: Partial<StoreEnv>): void {
  env = overrides ? { ...env, ...overrides } : defaultEnv();
}

/** Test hook: reset store state, autosave and env. */
export function resetGameStore(): void {
  stopAutosave();
  lastSaved = null;
  durable = null;
  takeOverNext = false;
  claimed = false;
  unclaimed = [];
  changedAt = 0;
  loadedAt = 0;
  env = defaultEnv();
  useGameStore.setState({ session: null, loadState: "idle", notice: null, staleTab: false });
  useActiveGameFlag.getState().setInProgress(false);
}

// ---------------------------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------------------------

/** Select from the current game (shallow-compared). undefined when no game is loaded. */
export function useGameValue<T>(selector: (game: Game) => T): T | undefined {
  return useGameStore(useShallow((s) => (s.session ? selector(s.session.game) : undefined)));
}

/** Seat-scoped selection (PERF-002): re-renders only when the selected slice changes. */
export function useSeat<T>(seatId: SeatId, selector: (seat: Seat, game: Game) => T): T | undefined {
  return useGameStore(
    useShallow((s) => {
      const game = s.session?.game;
      const seat = game?.seats.find((x) => x.id === seatId);
      return game && seat ? selector(seat, game) : undefined;
    }),
  );
}

export function useDispatch(): GameStoreState["dispatch"] {
  return useGameStore((s) => s.dispatch);
}

export function useUndoState(): { canUndo: boolean; canRedo: boolean } {
  return useGameStore(
    useShallow((s) => ({
      canUndo: s.session ? canUndo(s.session) : false,
      canRedo: s.session ? canRedo(s.session) : false,
    })),
  );
}

/** What undo / redo would change, for a label next to the buttons (see `stepLabel`). */
export function useUndoSteps(): { undo: HistoryStep | null; redo: HistoryStep | null } {
  const session = useGameStore((s) => s.session);
  return useMemo(
    () => ({
      undo: session ? undoStep(session) : null,
      redo: session ? redoStep(session) : null,
    }),
    [session],
  );
}
