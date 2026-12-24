// @req ARCH-006 @req PERF-002 @req PWA-004
import { act, render } from "@testing-library/react";
import { Dexie } from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { counterValue, remaining, seededRng } from "@/engine";
import { useActiveGameFlag } from "@/lib/app/activeGame";
import { LAST_MOMENT_KEY, loadActive, TcgDb } from "@/lib/db";
import { NAMES, testPreset } from "../../tests/unit/helpers/engine";
import {
  configureGameStore,
  flushAutosave,
  isInProgress,
  resetGameStore,
  startAutosave,
  useDispatch,
  useGameStore,
  useGameValue,
  useSeat,
  useUndoState,
  useUndoSteps,
} from "./gameStore";

let db: TcgDb;
let clock = 1_000_000;
let saves = 0;

beforeEach(() => {
  localStorage.clear();
  db = new TcgDb(`store-${Math.random()}`);
  saves = 0;
  db.games.hook("creating", () => {
    saves++;
  });
  db.games.hook("updating", () => {
    saves++;
  });
  clock = 1_000_000;
  configureGameStore({ now: () => clock, rng: seededRng(9), db: () => db, autosaveMs: 30 });
});

afterEach(async () => {
  resetGameStore();
  db.close();
  await Dexie.delete(db.name);
});

const config = () => ({
  preset: testPreset(),
  seats: NAMES.map((name, i) => ({ id: `s${i + 1}`, name })),
  firstSeatId: "s1",
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("gameStore", () => {
  it("newGame + dispatch inject now and rng", () => {
    const g = useGameStore.getState().newGame(config());
    expect(g.createdAt).toBe(1_000_000);
    clock = 1_000_500;
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -2 });
    const game = useGameStore.getState().session!.game;
    expect(counterValue(game, "life", "s1")).toBe(18);
    expect(game.log.at(-1)!.at).toBe(1_000_500);
    const before = useGameStore.getState().session;
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "nope", seatId: "s1", delta: 1 });
    expect(useGameStore.getState().session).toBe(before);
    useGameStore.getState().dispatch({ type: "UNDO" });
    expect(counterValue(useGameStore.getState().session!.game, "life", "s1")).toBe(20);
  });

  it("dispatch without a session is a no-op", () => {
    useGameStore.getState().dispatch({ type: "PASS_TURN" });
    expect(useGameStore.getState().session).toBeNull();
  });

  // @req ARCH-006
  it("autosaves debounced (one write for a burst) and resume() restores it", async () => {
    useGameStore.getState().newGame(config());
    for (let i = 0; i < 5; i++) {
      clock += 100;
      useGameStore
        .getState()
        .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: -1 });
    }
    expect(saves).toBe(0);
    // wait for the debounced write (robust under load instead of a fixed sleep)
    await vi.waitFor(() => expect(saves).toBe(1), { timeout: 3000, interval: 10 });
    const saved = await loadActive(db);
    expect(counterValue(saved.session!.game, "life", "s2")).toBe(15);
    // resume in a fresh store
    useGameStore.setState({ session: null });
    expect(await useGameStore.getState().resume()).toBe(true);
    expect(counterValue(useGameStore.getState().session!.game, "life", "s2")).toBe(15);
    expect(useGameStore.getState().loadState).toBe("loaded");
  });

  // @req ARCH-006
  it("flushes on visibilitychange (hidden) and pagehide", async () => {
    configureGameStore({ autosaveMs: 60_000 });
    useGameStore.getState().newGame(config());
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -1 });
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await sleep(20);
    expect(saves).toBe(0);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(saves).toBe(1), { timeout: 3000, interval: 10 });
    clock += 5000;
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s3", delta: -1 });
    window.dispatchEvent(new Event("pagehide"));
    await vi.waitFor(() => expect(saves).toBe(2), { timeout: 3000, interval: 10 });
    await flushAutosave(); // nothing pending
    expect(saves).toBe(2);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  // @req REL-001 @req TMR-021 @req TMR-044
  it("closing the page keeps the last tap and brings a running game back paused", async () => {
    configureGameStore({ autosaveMs: 60_000 });
    const { dispatch, newGame } = useGameStore.getState();
    newGame({ ...config(), timer: { mode: "bank", bankMs: 600_000 } });
    dispatch({ type: "START_GAME" });
    await flushAutosave();
    clock += 20_000;
    dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: -3 });
    // The page goes away: no time for IndexedDB, only for what is synchronous.
    const live = db;
    configureGameStore({ db: () => ({ transaction: () => new Promise(() => {}) }) as never });
    window.dispatchEvent(new Event("pagehide"));
    resetGameStore();
    clock += 30 * 60_000;
    configureGameStore({ now: () => clock, rng: seededRng(9), db: () => live, autosaveMs: 30 });
    expect(await useGameStore.getState().enterPlay()).toBe(true);
    const game = useGameStore.getState().session!.game;
    expect(counterValue(game, "life", "s2")).toBe(17);
    expect(game.timer).toMatchObject({ status: "paused", pausedReason: "background" });
    expect(remaining(game, "s1", clock)).toBe(580_000);
    // Stored right away; the record has done its job.
    expect(counterValue((await loadActive(live)).session!.game, "life", "s2")).toBe(17);
    expect(localStorage.getItem(LAST_MOMENT_KEY)).toBeNull();
  });

  // @req TMR-021
  it("with auto-pause off the clock keeps running while the page is closed", async () => {
    configureGameStore({ autosaveMs: 60_000 });
    const { dispatch, newGame } = useGameStore.getState();
    newGame({ ...config(), timer: { mode: "bank", bankMs: 600_000, autoPauseBackground: false } });
    dispatch({ type: "START_GAME" });
    window.dispatchEvent(new Event("pagehide"));
    useGameStore.setState({ session: null });
    clock += 60_000;
    await useGameStore.getState().enterPlay();
    const game = useGameStore.getState().session!.game;
    expect(game.timer.status).toBe("running");
    expect(remaining(game, "s1", clock)).toBe(540_000);
  });

  it("nothing is recorded without a game, for a saved game without clocks, or after clear()", async () => {
    startAutosave();
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(LAST_MOMENT_KEY)).toBeNull();
    useGameStore.getState().newGame(config());
    await flushAutosave();
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(LAST_MOMENT_KEY)).toBeNull();
    clock += 10;
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -1 });
    window.dispatchEvent(new Event("pagehide"));
    await useGameStore.getState().clear();
    expect(localStorage.getItem(LAST_MOMENT_KEY)).toBeNull();
  });

  it("autosave failures are reported and retried on the next change", async () => {
    useGameStore.getState().newGame(config());
    await flushAutosave();
    const broken = new TcgDb(`broken-${Math.random()}`);
    broken.close();
    configureGameStore({
      db: () =>
        ({ ...broken, transaction: () => Promise.reject(new Error("quota")) }) as unknown as TcgDb,
    });
    const warn = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...a: unknown[]) => warnings.push(a);
    try {
      useGameStore
        .getState()
        .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -1 });
      await flushAutosave();
      expect(warnings).toHaveLength(1);
    } finally {
      console.warn = warn;
    }
  });

  it("resume reports a corrupt stored game and clear() removes it", async () => {
    useGameStore.getState().newGame(config());
    await flushAutosave();
    const id = useGameStore.getState().session!.game.id;
    await db.games.update(id, { game: { broken: true } as never });
    useGameStore.setState({ session: null });
    expect(await useGameStore.getState().resume()).toBe(false);
    expect(useGameStore.getState().notice).toBe("corrupt");
    useGameStore.getState().dismissNotice();
    expect(useGameStore.getState().notice).toBeNull();
    useGameStore.getState().newGame(config());
    await flushAutosave();
    await useGameStore.getState().clear();
    expect(useGameStore.getState().session).toBeNull();
    expect((await loadActive(db)).session).toBeNull();
  });

  // @req PWA-004
  it("keeps the active-game flag in sync", () => {
    startAutosave();
    useGameStore.getState().newGame(config());
    expect(useActiveGameFlag.getState().inProgress).toBe(false);
    useGameStore
      .getState()
      .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -1 });
    expect(useActiveGameFlag.getState().inProgress).toBe(true);
    useGameStore.getState().dispatch({ type: "END_GAME", winners: ["s1"] });
    expect(useActiveGameFlag.getState().inProgress).toBe(false);
    expect(isInProgress(undefined)).toBe(false);
    const g = useGameStore.getState().session!.game;
    expect(isInProgress({ ...g, status: "running" })).toBe(true);
    expect(isInProgress({ ...g, status: "paused" })).toBe(true);
  });
});

describe("seat-scoped hooks", () => {
  // @req PERF-002
  it("a change on seat A does not re-render seat B", () => {
    useGameStore.getState().newGame(config());
    const renders: Record<string, number> = { s1: 0, s2: 0, header: 0 };
    function SeatTile({ id }: { id: string }) {
      const view = useSeat(id, (seat, game) => ({
        name: seat.name,
        life: counterValue(game, "life", seat.id),
      }));
      renders[id]!++;
      return <div data-testid={id}>{`${view?.name}:${view?.life}`}</div>;
    }
    function Header() {
      const turn = useGameValue((g) => g.turn.turnNumber);
      const undo = useUndoState();
      const dispatch = useDispatch();
      renders.header!++;
      return (
        <button
          onClick={() => dispatch({ type: "PASS_TURN" })}
        >{`${turn}:${String(undo.canUndo)}`}</button>
      );
    }
    const { getByTestId } = render(
      <>
        <Header />
        <SeatTile id="s1" />
        <SeatTile id="s2" />
      </>,
    );
    expect(renders).toEqual({ s1: 1, s2: 1, header: 1 });
    act(() => {
      useGameStore
        .getState()
        .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -3 });
    });
    expect(getByTestId("s1").textContent).toBe("Bethany:17");
    expect(renders.s1).toBe(2);
    expect(renders.s2).toBe(1);
    expect(renders.header).toBe(2); // canUndo flipped
    act(() => {
      clock += 5000;
      useGameStore
        .getState()
        .dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -1 });
    });
    expect(renders.s2).toBe(1);
    expect(renders.header).toBe(2);
  });

  it("hooks return undefined without a game; useUndoSteps describes the next undo / redo", () => {
    function Probe() {
      const v = useGameValue((g) => g.preset.name);
      const s = useSeat("s1", (seat) => seat.name);
      const { undo, redo } = useUndoSteps();
      return (
        <span data-testid="p">{`${String(v)}|${String(s)}|${undo?.delta}|${redo?.delta}`}</span>
      );
    }
    const { getByTestId } = render(<Probe />);
    expect(getByTestId("p").textContent).toBe("undefined|undefined|undefined|undefined");
    act(() => {
      useGameStore.getState().newGame(config());
      const { dispatch } = useGameStore.getState();
      dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -3 });
      dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: 2 });
      dispatch({ type: "UNDO" });
    });
    expect(getByTestId("p").textContent).toBe("Test|Bethany|-3|2");
  });
});
