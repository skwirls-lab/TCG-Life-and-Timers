/**
 * Overlay stack for Back-button handling (SEAT-005, D-043).
 *
 * Every open overlay (sheet, dialog, paywall…) and every step inside a page (src/lib/nav/
 * backLevels.ts) owns one history entry, pushed when it opens, so Android/browser Back closes the
 * TOP one only. Entries are kept in a stack that mirrors the history entries:
 * - `push(close)` adds an entry and pushes `{ overlay: id, overlays: [ids so far] }` onto history.
 * - `release(id)` (programmatic close / unmount) marks the entry closed. Closed entries at the top
 *   of the stack are trimmed on the next task with ONE `history.go(-k)`. Deferring the trim means
 *   an overlay opened in the same tick (close A → open B) stacks above A's entry instead of being
 *   closed by A's history.back(); A's entry is then trimmed together with B's later. A closed entry
 *   below an open one (e.g. the seat menu closed under the paywall) stays until the top closes.
 * - A popstate we caused (trim) is ignored. Any other popstate is the user going Back: entries
 *   above the entry we landed on are popped and their overlays closed. If only already-closed
 *   entries were popped, the top open overlay closes instead (one Back = one visible close).
 * - When the page navigated meanwhile (the current history entry isn't our top entry), trimmed
 *   entries are dropped without going back, so closing an overlay never undoes a navigation.
 *
 * Entries outlive the page's memory (a reload, or coming back from another page, lands on a
 * marked entry while the stack is empty). They are taken in again as closed entries: a page that
 * restores its step claims its own back with `claim(id)`, and `settle()` steps over the rest in
 * one go, so Back never needs a press that does nothing.
 */

export interface OverlayHistory {
  readonly state: unknown;
  pushState(data: unknown, unused: string): void;
  go(delta: number): void;
}

export interface OverlayEnv {
  history: OverlayHistory;
  addPopListener(fn: (state: unknown) => void): () => void;
  defer(fn: () => void): void;
}

interface Entry {
  id: string;
  close: () => void;
  open: boolean;
}

export interface OverlayStack {
  push(close: () => void): string;
  /** `push` with a fixed id; takes over the history entry of that id when there still is one. */
  claim(id: string, close: () => void): void;
  release(id: string): void;
  /**
   * Drop an entry whose history entry the page is about to replace or leave (MENU: a page opened
   * from the center menu): no close callback and no history traversal, ever. The caller removes
   * the `{ overlay: id }` mark from the current history entry.
   */
  forget(id: string): void;
  /** Step over entries left behind by an earlier life of this page that nobody claimed. */
  settle(): void;
  /**
   * Leave for another page: drops every entry (nothing is closed) and resolves once history is
   * back on the page's own entry, so the next page sits right on top of it.
   */
  collapse(): Promise<void>;
  /** Resolves once no trim is waiting or on its way (history.state is the final one). */
  idle(): Promise<void>;
  /** Ids from bottom to top, with open flags (tests/diagnostics). */
  snapshot(): { id: string; open: boolean }[];
}

/** The ids of our entries up to and including the current one ([] on a page's own entry). */
function overlayIdsOf(state: unknown): string[] {
  if (!state || typeof state !== "object") return [];
  const { overlay, overlays } = state as { overlay?: unknown; overlays?: unknown };
  if (typeof overlay !== "string") return [];
  const ids = Array.isArray(overlays) ? overlays.filter((x) => typeof x === "string") : [];
  return ids.at(-1) === overlay ? ids : [overlay];
}

/** history.go() that never lands (out of range) must not keep anyone waiting. */
const TRAVERSE_TIMEOUT_MS = 500;

export function createOverlayStack(env: OverlayEnv): OverlayStack {
  const stack: Entry[] = [];
  const prefix = Math.random().toString(36).slice(2, 8);
  let seq = 0;
  /** popstate events caused by our own trims. */
  let expected = 0;
  let trimScheduled = false;
  let unlisten: (() => void) | null = null;
  let waiting: (() => void)[] = [];

  const listen = () => {
    unlisten ??= env.addPopListener(onPop);
  };
  const maybeUnlisten = () => {
    if (stack.length === 0 && expected === 0 && unlisten) {
      unlisten();
      unlisten = null;
    }
  };
  const wake = () => {
    if (trimScheduled || expected > 0) return;
    const run = waiting;
    waiting = [];
    for (const fn of run) fn();
  };

  const ghost = (id: string): Entry => ({ id, open: false, close: () => {} });

  /** Take in the entries of an earlier life of this page (see the header). */
  function absorb(): void {
    if (stack.length > 0 || expected > 0) return;
    const ids = overlayIdsOf(env.history.state);
    if (ids.length === 0) return;
    listen();
    stack.push(...ids.map(ghost));
  }

  /** Drop the top `k` entries and step history back over them (unless the page navigated). */
  function drop(k: number): void {
    if (k > 0) {
      const topId = stack[stack.length - 1]!.id;
      stack.splice(stack.length - k, k);
      if (overlayIdsOf(env.history.state).at(-1) === topId) {
        listen();
        expected++;
        env.history.go(-k);
      }
    }
    maybeUnlisten();
  }

  function trim(): void {
    trimScheduled = false;
    let k = 0;
    while (k < stack.length && !stack[stack.length - 1 - k]!.open) k++;
    drop(k);
    wake();
  }

  function scheduleTrim(): void {
    if (trimScheduled) return;
    trimScheduled = true;
    env.defer(trim);
  }

  function closeEntry(e: Entry): void {
    e.open = false;
    e.close();
  }

  function onPop(state: unknown): void {
    if (expected > 0) {
      expected--;
      maybeUnlisten();
      wake();
      return;
    }
    if (stack.length === 0) return;
    const ids = overlayIdsOf(state);
    const landed = ids.at(-1);
    const idx = landed === undefined ? -1 : stack.findIndex((e) => e.id === landed);
    if (idx < 0 && ids.length > stack.length && stack.every((e, i) => e.id === ids[i])) {
      // Forward, onto something that is closed by now: nothing to show there, so come back.
      stack.push(...ids.slice(stack.length).map(ghost));
      scheduleTrim();
      return;
    }
    const popped = stack.splice(idx + 1);
    const openPopped = popped.filter((e) => e.open);
    for (const e of openPopped.reverse()) closeEntry(e);
    // (Nothing popped at all: we came back to our top entry from another page.)
    if (popped.length > 0 && openPopped.length === 0) {
      const top = [...stack].reverse().find((e) => e.open);
      if (top) closeEntry(top);
    }
    if (stack.length > 0 && !stack[stack.length - 1]!.open) scheduleTrim();
    maybeUnlisten();
  }

  function add(id: string, close: () => void): void {
    listen();
    stack.push({ id, close, open: true });
    env.history.pushState({ overlay: id, overlays: stack.map((e) => e.id) }, "");
  }

  const idle = () =>
    new Promise<void>((resolve) => {
      if (!trimScheduled && expected === 0) return resolve();
      waiting.push(resolve);
    });

  return {
    push(close) {
      absorb();
      const id = `${prefix}-${++seq}`;
      add(id, close);
      return id;
    },
    claim(id, close) {
      absorb();
      const e = stack.find((x) => x.id === id);
      if (e) {
        e.open = true;
        e.close = close;
      } else add(id, close);
    },
    release(id) {
      const e = stack.find((x) => x.id === id);
      if (!e || !e.open) return;
      e.open = false;
      scheduleTrim();
    },
    forget(id) {
      const i = stack.findIndex((x) => x.id === id);
      if (i < 0) return;
      stack.splice(i, 1);
      maybeUnlisten();
    },
    settle() {
      absorb();
      if (stack.length > 0 && !stack[stack.length - 1]!.open) scheduleTrim();
    },
    async collapse() {
      await idle();
      absorb();
      drop(stack.length);
      if (expected === 0) return;
      await Promise.race([
        idle(),
        new Promise<void>((resolve) => setTimeout(resolve, TRAVERSE_TIMEOUT_MS)),
      ]);
    },
    idle,
    snapshot: () => stack.map((e) => ({ id: e.id, open: e.open })),
  };
}

let shared: OverlayStack | null = null;

/** The page-wide stack (browser history + popstate). */
export function overlayStack(): OverlayStack {
  shared ??= createOverlayStack({
    history: window.history,
    addPopListener: (fn) => {
      const h = (ev: PopStateEvent) => fn(ev.state);
      window.addEventListener("popstate", h);
      return () => window.removeEventListener("popstate", h);
    },
    defer: (fn) => {
      setTimeout(fn, 0);
    },
  });
  return shared;
}

/** Test hook: start over with an empty stack. */
export function resetOverlayStackForTests(): void {
  shared = null;
}
