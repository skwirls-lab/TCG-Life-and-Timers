/**
 * Undo / redo (GAME-015, HIST-013, CTR-005).
 *
 * DESIGN (frozen): history is a snapshot stack that lives OUTSIDE the serializable Game, in a
 * `GameSession { game, past, future }`. Snapshots share structure with each other (the reducer is
 * immutable), so memory stays small; `past` is capped at UNDO_LIMIT (100 ≥ the required 50).
 * Persistence stores only `session.game` (the undo buffer is not persisted; it restarts empty
 * after a reload) so autosave stays cheap.
 *
 * - Every state-changing action pushes the previous game onto `past` and clears `future`,
 *   except INP-006 batched merges, which extend the undo step their log entry belongs to. When
 *   other players' steps came after it, the change is applied to those snapshots too, so every
 *   player's burst stays one step that can be undone on its own.
 * - Linked effects (commander damage + life) are one action → one undo step.
 * - UNDO_TO(eventId) restores the snapshot taken just before that event (reverting it and
 *   everything after); the skipped states go to `future` so REDO re-applies them in order.
 * - UNDO_ELIMINATION(seatId) takes one elimination out of the timeline, with the change that
 *   caused it, and keeps what the other players did since (see `undoElimination`). REDO puts it
 *   back.
 * - "Sticky" seat cosmetics (rename, art, color, profile, rotation, contrast) and the layout
 *   variant (SET_LAYOUT, LAY-003) are not undo steps: they apply to the current game AND every
 *   snapshot, so undoing a life change never reverts a name, background or layout.
 * - Pause / resume (TMR-020/021) are not undo steps either (B-1): a restored game keeps the
 *   current pause. Nor are automatic clock changes that knock nobody out (overtime starting, a
 *   flag, added time, "time is up" for blockers).
 *
 * Clocks (`restoreClocks`). Each snapshot carries a mark of when it was left, on the wall clock
 * and on the session's running clock (time during which the game's clocks ran: not paused, ended
 * or idle). Restoring a snapshot:
 * - the same player held the clock all along: the time is theirs, so their clock simply goes on;
 * - exactly one recent turn or priority change (RECENT_HANDOVER_MS) is undone: the time since is
 *   charged to the player who gets the clock back (TMR-004: as if they had never passed);
 * - otherwise the clocks go back to what they showed at that point and run on from now.
 * Paused, ended and idle time is never charged to anybody, an undo never times a player out, and
 * the round timer never goes back.
 */
import { RECENT_HANDOVER_MS, UNDO_LIMIT } from "./options";
import { reduce, reduceWithMeta, type ReduceContext } from "./reducer";
import { evaluate, seatLoseTriggerIds } from "./thresholds";
import { parseCounterKey } from "./keys";
import { dueKind, projectTimer, timerEngaged } from "./timer/clock";
import { syncTimer, TIMER_ACTION_TYPES } from "./timer/reducer";
import { timerEvent } from "./timer/settle";
import type { TimerState } from "./timer/types";
import type { CounterKey, Game, GameAction, GameEvent, SeatId } from "./types";

/** What the session remembers about a snapshot, next to it. */
export interface StepMark {
  /** Wall time when the snapshot stopped being the current game. */
  at: number;
  /** The session's running clock at that moment (see `GameSession.running`). */
  ran: number;
  /** past: the action that came after this state. future: the action that led to it. */
  action: GameAction["type"];
}

export interface GameSession {
  game: Game;
  /** Oldest first; the last entry is the state before the most recent undo step. */
  past: Game[];
  /** Next redo state first. */
  future: Game[];
  /** INP-006: the previous action may be extended by batching (false right after undo/redo). */
  batchOpen?: boolean;
  /** Marks of `past` / `future`, same order (sessions built by hand may leave them out). */
  pastMarks?: StepMark[];
  futureMarks?: StepMark[];
  /** Total time the game's clocks ran in this session (`ms`), as of `at`. */
  running?: { at: number; ms: number };
}

export function createSession(game: Game): GameSession {
  return { game, past: [], future: [], batchOpen: false };
}

export const STICKY_ACTIONS = [
  "SEAT_RENAME",
  "SEAT_SET_ART",
  "SEAT_SET_COLOR",
  "SEAT_SET_PROFILE",
  "SEAT_SET_ROTATION",
  "SEAT_SET_CONTRAST",
  "SET_LAYOUT",
] as const satisfies readonly GameAction["type"][];

const STICKY: ReadonlySet<string> = new Set(STICKY_ACTIONS);

export function canUndo(s: GameSession): boolean {
  return s.past.length > 0;
}

export function canRedo(s: GameSession): boolean {
  return s.future.length > 0;
}

const hasEvent = (g: Game, id: string) => g.log.some((e) => e.id === id);

/** Timer actions that never become undo steps (B-1). */
export const PAUSE_ACTIONS = [
  "TIMER_PAUSE",
  "TIMER_RESUME",
] as const satisfies readonly GameAction["type"][];

/** A pause / resume log entry (not part of any undo step). */
const isPauseEvent = (e: GameEvent) =>
  e.kind === "timer" && (e.meta?.action === "pause" || e.meta?.action === "resume");

// ---------------------------------------------------------------------------------------------
// Running time and marks
// ---------------------------------------------------------------------------------------------

/** The session's running clock moved on to `now`. */
function tick(s: GameSession, now: number): { at: number; ms: number } {
  const r = s.running ?? { at: s.game.timer.runningSince ?? now, ms: 0 };
  const ran = s.game.timer.status === "running" ? Math.max(0, now - r.at) : 0;
  return { at: Math.max(r.at, now), ms: r.ms + ran };
}

/** Marks for `states`; missing ones count as left now, with no time to charge. */
function marksFor(marks: StepMark[] | undefined, states: Game[], now: StepMark): StepMark[] {
  return marks?.length === states.length ? marks : states.map(() => now);
}

/** When this session last changed (for history actions dispatched without a time). */
const lastTime = (s: GameSession): number =>
  s.running?.at ?? s.game.activity.lastAt ?? s.game.createdAt;

// ---------------------------------------------------------------------------------------------
// Restoring clocks
// ---------------------------------------------------------------------------------------------

const CLOCK_ACTIONS: ReadonlySet<string> = new Set(TIMER_ACTION_TYPES);

const started = (t: TimerState) => t.status === "running" || t.status === "paused";

/** Who holds the clock in which turn ("" = the game is over: the clock is where it was). */
const handKey = (g: Game) =>
  g.timer.status === "ended" ? "" : `${g.turn.turnNumber}|${g.timer.holder ?? ""}`;

const someoneDue = (g: Game, t: TimerState) =>
  g.seats.some((s) => {
    const c = t.clocks[s.id];
    return !s.eliminated && c !== undefined && dueKind(c, t.config) !== null;
  });

/** Clocks that are already at 0:00 keep counting as flagged: a restore never times anyone out. */
function flagDue(g: Game, t: TimerState): TimerState {
  if (!someoneDue(g, t)) return t;
  const clocks = { ...t.clocks };
  for (const s of g.seats) {
    const c = clocks[s.id];
    if (c && !s.eliminated && dueKind(c, t.config)) clocks[s.id] = { ...c, state: "flagged" };
  }
  return { ...t, clocks };
}

/**
 * `target` (left at `mark`) becomes the current game again. `path` = the states from `target` to
 * the current game, both included; `actions` = the action types between them.
 */
function restoreClocks(
  target: Game,
  mark: StepMark,
  path: { game: Game; mark: StepMark }[],
  actions: GameAction["type"][],
  running: { at: number; ms: number },
): Game {
  const t = target.timer;
  if (!timerEngaged(t) || !started(t)) return target;
  const now = running.at;
  const current = path.at(-1)!.game;
  const cur = projectTimer(current.timer, now);
  const base = projectTimer(t, mark.at);
  const elapsed = Math.max(0, running.ms - mark.ran);

  const sameClocks = path.every(
    ({ game: g }) =>
      g.id === target.id && g.timer.mode === t.mode && (started(g.timer) || g.status === "ended"),
  );
  // Turn / priority changes on the way, and the running clock when the last one happened.
  let moves = 0;
  let movedAt = mark.ran;
  let hand = handKey(target);
  for (let i = 1; i < path.length; i++) {
    const next = handKey(path[i]!.game);
    if (next === "" || next === hand) continue;
    moves++;
    hand = next;
    movedAt = path[i - 1]!.mark.ran;
  }

  let timer: TimerState;
  if (sameClocks && moves === 0 && !actions.some((a) => CLOCK_ACTIONS.has(a))) {
    // Nothing on the way touched the clocks: they are where they are.
    if (current.timer === t) return target;
    const clocks = { ...base.clocks };
    for (const id of Object.keys(clocks)) clocks[id] = cur.clocks[id] ?? clocks[id]!;
    timer = { ...base, clocks };
    if (started(cur) && cur.holdFreeMs !== undefined) timer.holdFreeMs = cur.holdFreeMs;
    if (started(cur) && cur.blockers) timer.blockers = cur.blockers;
  } else {
    timer = base;
    const recent = moves === 0 || (moves === 1 && running.ms - movedAt <= RECENT_HANDOVER_MS);
    if (sameClocks && recent && elapsed > 0) {
      const charged = projectTimer(
        { ...base, status: "running", runningSince: now - elapsed },
        now,
      );
      if (someoneDue(target, base) || !someoneDue(target, charged)) {
        // Plain case: nothing stopped in between, so the snapshot itself is already exact.
        if (
          t.status === "running" &&
          current.timer.status === "running" &&
          elapsed === now - mark.at &&
          !someoneDue(target, charged)
        )
          return target;
        timer = charged;
      }
    }
  }
  timer = flagDue(target, timer);

  // Running or paused like the current game; a game that was over (or idle) goes on as it was.
  const status = started(cur) ? cur.status : base.status;
  const reason = started(cur) ? cur.pausedReason : base.pausedReason;
  const { pausedReason: _p, ...rest } = timer;
  timer = {
    ...rest,
    status,
    runningSince: status === "running" ? now : null,
    ...(status === "paused" ? { pausedReason: reason ?? "user" } : {}),
  };
  // The round timer is real time: it never goes back (its extra turns do).
  const round = sameClocks && timer.match && cur.match ? cur.match.remainingMs : undefined;
  if (round !== undefined) timer.match = { ...timer.match!, remainingMs: round };
  const out: Game = { ...target, timer };
  // Time was called since this state was current: keep the "time called" entry in the log.
  if (round === undefined || round > 0 || t.match!.remainingMs <= 0) return out;
  const called = current.log.find((e) => e.kind === "timer" && e.meta?.action === "matchEnd");
  const meta = { action: "matchEnd", extraTurns: t.match!.extraTurnsRemaining ?? 0 };
  return timerEvent(out, now, meta, { at: called?.at ?? now });
}

// ---------------------------------------------------------------------------------------------
// History moves
// ---------------------------------------------------------------------------------------------

/** Go back to `past[index]`; the states after it become redo steps. */
function back(s: GameSession, index: number, at: number): GameSession {
  const running = tick(s, at);
  const here: StepMark = { at: running.at, ran: running.ms, action: "UNDO" };
  const past = marksFor(s.pastMarks, s.past, here);
  const future = marksFor(s.futureMarks, s.future, here);
  const path = s.past.slice(index).map((game, k) => ({ game, mark: past[index + k]! }));
  path.push({ game: s.game, mark: here });
  const actions = past.slice(index).map((m) => m.action);
  return {
    game: restoreClocks(s.past[index]!, past[index]!, path, actions, running),
    past: s.past.slice(0, index),
    pastMarks: past.slice(0, index),
    future: [...path.slice(1).map((p) => p.game), ...s.future],
    // Each redo step remembers the action that led to it.
    futureMarks: [...path.slice(1).map((p, k) => ({ ...p.mark, action: actions[k]! })), ...future],
    batchOpen: false,
    running,
  };
}

function redo(s: GameSession, at: number): GameSession {
  const [next, ...rest] = s.future;
  if (!next) return s;
  const running = tick(s, at);
  const here: StepMark = { at: running.at, ran: running.ms, action: "REDO" };
  const [mark, ...restMarks] = marksFor(s.futureMarks, s.future, here);
  const action = mark!.action;
  const path = [
    { game: next, mark: mark! },
    { game: s.game, mark: here },
  ];
  return {
    game: restoreClocks(next, mark!, path, [action], running),
    past: [...s.past, s.game].slice(-UNDO_LIMIT),
    pastMarks: [...marksFor(s.pastMarks, s.past, here), { ...here, action }].slice(-UNDO_LIMIT),
    future: rest,
    futureMarks: restMarks,
    batchOpen: false,
    running,
  };
}

function undoTo(s: GameSession, eventId: string, at: number): GameSession {
  const first = s.game.log.findIndex((e) => e.id === eventId);
  if (first < 0) return s;
  // Pause / resume entries are not undo steps: "undo to" one of them reverts the first
  // undoable event after it (nothing when there is none).
  const target = s.game.log.slice(first).find((e) => !isPauseEvent(e));
  if (!target) return s;
  for (let i = s.past.length - 1; i >= 0; i--) {
    if (!hasEvent(s.past[i]!, target.id)) return back(s, i, at);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Undo one elimination
// ---------------------------------------------------------------------------------------------

const isOut = (g: Game, id: SeatId) => g.seats.find((s) => s.id === id)?.eliminated === true;

/** The parts of a game a step can change (clocks and bookkeeping aside). */
const content = (g: Game) =>
  JSON.stringify([
    g.log.map((e) => [e.id, e.to]),
    g.values,
    g.tokens,
    g.seats,
    g.turn.activeSeat,
    g.turn.turnNumber,
    g.options,
    g.enabledCounters,
    g.timer.config,
    g.status,
    g.result?.winners,
  ]);

/**
 * Undo the step in which `seatId` was eliminated (`base` → `first`) without the later steps:
 * - the step's elimination(s), the change that caused it and what it moved on are taken back, and
 *   so are later counter changes on the seats it knocked out (extra taps on the same total);
 * - everything else that happened since stays, in this state and in every later snapshot;
 * - the turn goes back to the player if they held it and nobody has passed, responded or touched
 *   the clocks since; otherwise the turn stays where it is and they simply play on.
 * When only extra taps on that seat followed, this is a plain undo to before the elimination.
 * Without the step in the undo buffer (after a reload) the seat is revived instead.
 */
function undoElimination(
  s: GameSession,
  seatId: SeatId,
  at: number,
  ctx: ReduceContext,
): GameSession {
  if (!isOut(s.game, seatId)) return s;
  const states = [...s.past, s.game];
  let i = states.length - 2;
  while (i >= 0 && isOut(states[i]!, seatId)) i--;
  const base = states[i];
  if (!base || base.id !== s.game.id || !base.seats.some((x) => x.id === seatId)) {
    return reduceSession(s, { type: "REVIVE", seatId, now: at }, ctx);
  }
  if (i === states.length - 2) return back(s, i, at);

  const first = states[i + 1]!;
  const out = new Set(
    first.seats.filter((x) => x.eliminated && !isOut(base, x.id)).map((x) => x.id),
  );
  const known = new Set(base.log.map((e) => e.id));
  const undone = new Set(first.log.filter((e) => !known.has(e.id)).map((e) => e.id));
  /** Nobody passed, responded, or changed the clocks or seats since the elimination. */
  const quiet = (g: Game): boolean =>
    !g.log.some(
      (e) =>
        !known.has(e.id) &&
        !undone.has(e.id) &&
        !isPauseEvent(e) &&
        /^(timer|turn|start|firstPlayer|seat)/.test(e.kind),
    );

  /** Apply the correction to a state after the elimination, as of `now`. */
  const fix = (g: Game, now: number): Game => {
    const turnBack =
      first.turn.activeSeat !== base.turn.activeSeat && out.has(base.turn.activeSeat) && quiet(g);
    const values: Record<CounterKey, number> = {};
    for (const [k, v] of Object.entries(g.values)) {
      const own = out.has(parseCounterKey(k).seatId ?? "");
      const reset = turnBack && first.values[k] !== base.values[k] && v === first.values[k];
      const was = own || reset ? base.values[k] : v;
      if (was !== undefined) values[k] = was;
    }
    const tokens = { ...g.tokens };
    for (const k of Object.keys(tokens)) {
      if (first.tokens[k] !== base.tokens[k] && tokens[k] === first.tokens[k])
        tokens[k] = base.tokens[k] ?? null;
    }
    let next: Game = {
      ...g,
      values,
      tokens,
      seats: g.seats.map((x) => {
        if (!out.has(x.id)) return x;
        const { eliminatedCause: _c, ...rest } = x;
        return { ...rest, eliminated: false };
      }),
      eliminations: g.eliminations.filter((e) => e.removed || !out.has(e.seatId)),
      pendingPrompts: g.pendingPrompts.filter((p) => !out.has(p.seatId)),
      log: g.log.filter((e) => {
        if (known.has(e.id)) return true;
        if (undone.has(e.id)) return e.kind === "turn" && !turnBack;
        return !(e.kind === "counter" && e.seatId !== undefined && out.has(e.seatId));
      }),
    };
    if (turnBack) {
      next = {
        ...next,
        turn: { ...base.turn, order: g.turn.order },
        timer: { ...base.timer, config: g.timer.config },
      };
    }
    const met = [...out].flatMap((id) => seatLoseTriggerIds(next, id));
    next = {
      ...next,
      suppressedTriggers: [...new Set([...next.suppressedTriggers, ...met])],
    };
    next = evaluate(next, now);
    if (next.status !== "ended") {
      next = { ...next, log: next.log.filter((e) => known.has(e.id) || e.kind !== "gameEnd") };
    }
    return syncTimer(next, now);
  };

  const running = tick(s, at);
  const here: StepMark = { at: running.at, ran: running.ms, action: "UNDO_ELIMINATION" };
  const marks = marksFor(s.pastMarks, s.past, here);
  let game = fix(s.game, running.at);
  const last = states.length - 1;
  if (game.turn.activeSeat === base.turn.activeSeat && quiet(s.game)) {
    // The clocks go back with the turn, by the same rules as for any other undo.
    const path = states.slice(i).map((g, k) => ({ game: g, mark: marks[i + k] ?? here }));
    const clocks = restoreClocks(
      { ...base, seats: game.seats },
      marks[i]!,
      path,
      marks.slice(i, last).map((m) => m.action),
      running,
    ).timer;
    game = syncTimer({ ...game, timer: { ...clocks, config: game.timer.config } }, running.at);
  }
  // The timeline without the step: later steps that only concerned these seats disappear.
  const past = s.past.slice(0, i);
  const pastMarks = marks.slice(0, i);
  let current = fix(first, marks[i]!.at);
  for (let k = i + 1; k < last; k++) {
    const after = k + 1 === last ? game : fix(states[k + 1]!, marks[k]!.at);
    if (content(after) !== content(current)) {
      past.push(current);
      pastMarks.push(marks[k]!);
    }
    current = after;
  }
  return {
    game,
    past,
    pastMarks,
    future: [s.game, ...s.future],
    futureMarks: [{ ...here, action: "ELIMINATE" }, ...marksFor(s.futureMarks, s.future, here)],
    batchOpen: false,
    running,
  };
}

// ---------------------------------------------------------------------------------------------
// Session reducer
// ---------------------------------------------------------------------------------------------

/** Automatic clock changes at 0:00 that leave seats, turn and result alone are not undo steps. */
function isAutomatic(action: GameAction, before: Game, after: Game): boolean {
  const auto =
    action.type === "TIMER_TIMEOUT" ||
    (action.type === "TIMER_BLOCKERS_END" && action.reason === "timeout");
  return (
    auto &&
    after.status === before.status &&
    after.seats === before.seats &&
    after.turn === before.turn
  );
}

/** Index of the undo step (in `past`) that created the log entry `id`; -1 when it is older. */
function stepOf(past: readonly Game[], id: string): number {
  let i = past.length - 1;
  while (i >= 0 && hasEvent(past[i]!, id)) i--;
  return i;
}

/** A merged change that did nothing but change the counter (nobody out, no prompt, no end). */
const onlyCounter = (a: Game, b: Game) =>
  a.log.length === b.log.length &&
  a.seats === b.seats &&
  a.turn === b.turn &&
  a.timer === b.timer &&
  a.status === b.status &&
  a.pendingPrompts === b.pendingPrompts;

/**
 * INP-006: extend the undo step of the merged log entry. With later steps of other players in
 * between, their snapshots get the change too (so undoing them keeps it). Null when it can't be
 * merged into a step of this session: the change becomes its own step.
 */
function mergeStep(
  s: GameSession,
  action: GameAction,
  merged: { game: Game; mergedInto?: string },
  ctx: ReduceContext,
): Game[] | null {
  const owner = merged.mergedInto === undefined ? -1 : stepOf(s.past, merged.mergedInto);
  if (owner < 0) return null;
  if (owner === s.past.length - 1) return s.past;
  if (!onlyCounter(s.game, merged.game)) return null;
  const past = s.past.slice(0, owner + 1);
  for (const g of s.past.slice(owner + 1)) {
    const r = reduceWithMeta(g, action, { ...ctx, allowMerge: true });
    if (r.mergedInto !== merged.mergedInto || !onlyCounter(g, r.game)) return null;
    past.push(r.game);
  }
  return past;
}

/** Session reducer: handles the history actions and records undo steps for everything else. */
export function reduceSession(s: GameSession, action: GameAction, ctx: ReduceContext): GameSession {
  const now = action.now ?? lastTime(s);
  switch (action.type) {
    case "UNDO":
      return s.past.length > 0 ? back(s, s.past.length - 1, now) : s;
    case "REDO":
      return redo(s, now);
    case "UNDO_TO":
      return undoTo(s, action.eventId, now);
    case "UNDO_ELIMINATION":
      return undoElimination(s, action.seatId, now, ctx);
    case "TIMER_PAUSE":
    case "TIMER_RESUME": {
      const game = reduce(s.game, action, ctx);
      return game === s.game ? s : { ...s, game, batchOpen: false, running: tick(s, now) };
    }
    default: {
      if (STICKY.has(action.type)) {
        const game = reduce(s.game, action, ctx);
        if (game === s.game) return s;
        const patch = (g: Game) => reduce(g, action, ctx);
        return { ...s, game, past: s.past.map(patch), future: s.future.map(patch) };
      }
      const allowMerge = (ctx.allowMerge ?? true) && s.batchOpen === true;
      let r = reduceWithMeta(s.game, action, { ...ctx, allowMerge });
      if (r.game === s.game) return s;
      const running = tick(s, now);
      if (isAutomatic(action, s.game, r.game)) return { ...s, game: r.game, running };
      const here: StepMark = { at: running.at, ran: running.ms, action: action.type };
      const pastMarks = marksFor(s.pastMarks, s.past, here);
      if (r.merged) {
        const past = mergeStep(s, action, r, ctx);
        if (past) {
          return {
            game: r.game,
            past,
            pastMarks,
            future: [],
            futureMarks: [],
            batchOpen: true,
            running,
          };
        }
        r = reduceWithMeta(s.game, action, { ...ctx, allowMerge: false });
      }
      return {
        game: r.game,
        past: [...s.past, s.game].slice(-UNDO_LIMIT),
        pastMarks: [...pastMarks, here].slice(-UNDO_LIMIT),
        future: [],
        futureMarks: [],
        batchOpen: true,
        running,
      };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Neighbouring states (steps.ts words them)
// ---------------------------------------------------------------------------------------------

export interface StepDiff {
  before: Game;
  after: Game;
  action?: GameAction["type"];
}

/** The step UNDO would take back. */
export function undoDiff(s: GameSession): StepDiff | null {
  const before = s.past.at(-1);
  if (!before) return null;
  const action = s.pastMarks?.length === s.past.length ? s.pastMarks.at(-1)?.action : undefined;
  return { before, after: s.game, ...(action ? { action } : {}) };
}

/** The step REDO would bring back. */
export function redoDiff(s: GameSession): StepDiff | null {
  const after = s.future[0];
  if (!after) return null;
  const action = s.futureMarks?.length === s.future.length ? s.futureMarks[0]?.action : undefined;
  return { before: s.game, after, ...(action ? { action } : {}) };
}
