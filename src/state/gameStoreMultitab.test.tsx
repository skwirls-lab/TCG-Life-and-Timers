// @req ARCH-006 @req GAME-016
/** B-2: the store's cross-tab guard — a tab whose game was taken over stops saving; "Use here". */
import { Dexie } from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { counterValue, createGame, createSession, reduceSession, seededRng } from "@/engine";
import { loadActive, saveActive, TcgDb } from "@/lib/db";
import type { ChannelLike } from "@/lib/db/tabGuard";
import { NAMES, testPreset } from "../../tests/unit/helpers/engine";
import { configureGameStore, flushAutosave, resetGameStore, useGameStore } from "./gameStore";

class FakeChannel implements ChannelLike {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  postMessage(data: unknown) {
    this.sent.push(data);
  }
  close() {
    this.onmessage = null;
  }
}

let name: string;
let db: TcgDb;
let other: TcgDb;
let ch: FakeChannel;

beforeEach(() => {
  name = `store-multitab-${Math.random()}`;
  db = new TcgDb(name);
  other = new TcgDb(name);
  ch = new FakeChannel();
  configureGameStore({
    now: () => 1_000_000,
    rng: seededRng(9),
    db: () => db,
    autosaveMs: 10_000,
    channel: () => ch,
  });
});

afterEach(async () => {
  resetGameStore();
  db.close();
  other.close();
  await Dexie.delete(name);
});

const config = () => ({
  preset: testPreset(),
  seats: NAMES.map((n, i) => ({ id: `s${i + 1}`, name: n })),
  firstSeatId: "s1",
});
const undoable = () => useGameStore.getState().session!.past.length > 0;
const hit = (delta: number) =>
  useGameStore.getState().dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta });

describe("B-2 store cross-tab guard", () => {
  it("announces new / loaded games; another tab's claim makes this tab stale and stops saving", async () => {
    const g = useGameStore.getState().newGame(config());
    expect(ch.sent.at(-1)).toMatchObject({ type: "claim", gameId: g.id });
    hit(-1);
    await flushAutosave();
    // Another tab opens the same game and changes it.
    const theirs = await loadActive(other);
    ch.onmessage?.({ data: { type: "claim", tabId: "other-tab", gameId: g.id } });
    expect(useGameStore.getState().staleTab).toBe(true);
    await saveActive(
      {
        ...theirs.session!,
        game: { ...theirs.session!.game, activity: { ...theirs.session!.game.activity } },
      },
      other,
    );
    // This (stale) tab keeps being tapped: nothing is written over the other tab's state.
    hit(-5);
    await flushAutosave();
    const stored = await loadActive(other);
    expect(counterValue(stored.session!.game, "life", "s2")).toBe(19);
    // "Use here" re-loads from IndexedDB and takes over.
    const sent = ch.sent.length;
    expect(await useGameStore.getState().takeOverHere()).toBe(true);
    expect(useGameStore.getState().staleTab).toBe(false);
    expect(counterValue(useGameStore.getState().session!.game, "life", "s2")).toBe(19);
    expect(ch.sent.length).toBe(sent + 1);
  });

  it("a save that finds another tab's game active (no broadcast) keeps it and turns stale", async () => {
    useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    // Another tab starts its own game without us hearing about it.
    const rng = seededRng(4);
    const g2 = createGame(config(), rng, 2_000_000);
    await saveActive(createSession(g2), other, { takeOver: true });
    hit(-1);
    await flushAutosave();
    expect(useGameStore.getState().staleTab).toBe(true);
    expect((await loadActive(other)).session?.game.id).toBe(g2.id);
  });

  // @req REL-001
  it("pages that only read the game never claim it, and follow the board in the other tab", async () => {
    const g = useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    // A second page (launcher, settings…) loads the game in this "tab".
    resetGameStore();
    let now = 2_000_000;
    configureGameStore({
      now: () => now,
      rng: seededRng(9),
      db: () => db,
      autosaveMs: 10_000,
      channel: () => ch,
    });
    ch.sent = [];
    expect(await useGameStore.getState().resume()).toBe(true);
    expect(ch.sent).toEqual([]);
    // The board (other tab) plays on; this page shows the new state when it comes back.
    const theirs = await loadActive(other);
    const next = reduceSession(
      theirs.session!,
      { type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: -4, now },
      { rng: seededRng(1) },
    );
    await saveActive(next, other, { changedAt: 2_000_000 });
    document.dispatchEvent(new Event("visibilitychange"));
    const lifeHere = () => counterValue(useGameStore.getState().session!.game, "life", "s2");
    await vi.waitFor(() => expect(lifeHere()).toBe(15));
    expect(useGameStore.getState().staleTab).toBe(false);
    // A change made here is applied to the newest stored state, and only then is the game claimed.
    await saveActive(
      reduceSession(
        next,
        { type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: -5, now: 2_010_000 },
        { rng: seededRng(1) },
      ),
      other,
      { changedAt: 2_010_000 },
    );
    now = 2_020_000;
    useGameStore.getState().dispatch({ type: "SET_OPTION", key: "autoRevive", value: false });
    await flushAutosave();
    expect(ch.sent.at(-1)).toMatchObject({ type: "claim", gameId: g.id });
    const stored = (await loadActive(other)).session!.game;
    expect(stored.options.autoRevive).toBe(false);
    expect(counterValue(stored, "life", "s2")).toBe(10);
    expect(lifeHere()).toBe(10);
  });

  // @req REL-001
  it("a change to a game that another tab has replaced never touches the new game", async () => {
    useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    resetGameStore();
    configureGameStore({
      now: () => 2_000_000,
      rng: seededRng(9),
      db: () => db,
      autosaveMs: 10_000,
      channel: () => ch,
    });
    ch.sent = [];
    await useGameStore.getState().resume();
    const g2 = createGame(config(), seededRng(4), 2_000_000);
    await saveActive(createSession(g2), other, { takeOver: true, changedAt: 2_000_000 });
    hit(-3);
    await flushAutosave();
    expect(ch.sent).toEqual([]);
    expect((await loadActive(other)).session?.game).toEqual(g2);
    expect(useGameStore.getState().session!.game.id).toBe(g2.id);
  });

  // @req REL-001
  it("the board opens with the game in memory when the database can't be read", async () => {
    useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    resetGameStore();
    const settings = { now: () => 2_000_000, rng: seededRng(9), autosaveMs: 10_000 };
    configureGameStore({ ...settings, db: () => db, channel: () => ch });
    await useGameStore.getState().resume();
    const broken = { kv: { get: () => Promise.reject(new Error("no storage")) } };
    configureGameStore({ db: () => broken as unknown as TcgDb });
    expect(await useGameStore.getState().enterPlay()).toBe(true);
    expect(counterValue(useGameStore.getState().session!.game, "life", "s2")).toBe(19);
    useGameStore.setState({ session: null, staleTab: true });
    await expect(useGameStore.getState().enterPlay()).rejects.toThrow("no storage");
  });

  // @req REL-001
  it("opening the board claims the game once; a stale tab that opens it takes over", async () => {
    useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    const sent = ch.sent.length;
    expect(await useGameStore.getState().enterPlay()).toBe(true);
    expect(ch.sent).toHaveLength(sent); // already ours: the undo history stays
    expect(undoable()).toBe(true);
    useGameStore.setState({ session: null });
    expect(await useGameStore.getState().enterPlay()).toBe(true);
    expect(ch.sent).toHaveLength(sent + 1);
    ch.onmessage?.({ data: { type: "claim", tabId: "other-tab", gameId: "g" } });
    expect(useGameStore.getState().staleTab).toBe(true);
    expect(await useGameStore.getState().enterPlay()).toBe(true);
    expect(useGameStore.getState().staleTab).toBe(false);
    expect(ch.sent).toHaveLength(sent + 2);
  });

  // @req REL-001
  it("'Use here' keeps this tab's copy when it changed last", async () => {
    let now = 1_000_000;
    configureGameStore({ now: () => now });
    const g = useGameStore.getState().newGame(config());
    hit(-1);
    await flushAutosave();
    ch.onmessage?.({ data: { type: "claim", tabId: "other-tab", gameId: g.id } });
    // The other tab only looked at it; the game went on here.
    now = 1_005_000;
    hit(-5);
    await flushAutosave();
    expect(counterValue((await loadActive(other)).session!.game, "life", "s2")).toBe(19);
    expect(await useGameStore.getState().takeOverHere()).toBe(true);
    expect(counterValue(useGameStore.getState().session!.game, "life", "s2")).toBe(14);
    expect(undoable()).toBe(true);
    expect(counterValue((await loadActive(other)).session!.game, "life", "s2")).toBe(14);
    // The other way round: the other tab changed it last.
    ch.onmessage?.({ data: { type: "claim", tabId: "other-tab", gameId: g.id } });
    now = 1_010_000;
    hit(-1);
    const theirs = (await loadActive(other)).session!;
    await saveActive(
      reduceSession(
        theirs,
        { type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: 6, now: 1_020_000 },
        { rng: seededRng(1) },
      ),
      other,
      { changedAt: 1_020_000 },
    );
    await useGameStore.getState().takeOverHere();
    expect(counterValue(useGameStore.getState().session!.game, "life", "s2")).toBe(20);
  });

  it("claims from other tabs are ignored while this tab has no game", () => {
    ch.onmessage?.({ data: { type: "claim", tabId: "x", gameId: "g" } });
    expect(useGameStore.getState().staleTab).toBe(false);
  });

  it("without a channel the guard is inert", async () => {
    configureGameStore({ channel: () => null });
    useGameStore.getState().newGame(config());
    hit(-2);
    await vi.waitFor(async () => {
      await flushAutosave();
      expect((await loadActive(other)).session).not.toBeNull();
    });
  });
});
