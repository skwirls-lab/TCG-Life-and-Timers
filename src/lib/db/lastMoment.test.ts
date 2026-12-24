// @req ARCH-006 @req REL-001
/** The synchronous record written when a page is hidden or closed (PRD Scenario 5). */
import { Dexie } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { counterValue, createSession, reduceSession, seededRng, type GameSession } from "@/engine";
import { newGame, T0 } from "../../../tests/unit/helpers/engine";
import { loadLatest, saveActive, TcgDb } from "./index";
import {
  clearLastMoment,
  LAST_MOMENT_KEY,
  LAST_MOMENT_MAX_CHARS,
  newerGame,
  readLastMoment,
  writeLastMoment,
} from "./lastMoment";

let db: TcgDb;
const rng = seededRng(1);
const hit = (s: GameSession, now: number, seatId = "s1") =>
  reduceSession(s, { type: "COUNTER_ADD", counterId: "life", seatId, delta: -1, now }, { rng });
const life = (s: GameSession | null) => s && counterValue(s.game, "life", "s1");

beforeEach(() => {
  db = new TcgDb(`moment-${Math.random()}`);
  localStorage.clear();
});
afterEach(async () => {
  db.close();
  await Dexie.delete(db.name);
});

describe("last-moment record", () => {
  it("wins over a stored game that is older, and only then", async () => {
    const s = hit(createSession(newGame()), T0 + 10);
    await saveActive(s, db, { changedAt: T0 + 10 });
    const last = hit(s, T0 + 5000);
    expect(writeLastMoment(last.game, T0 + 5000)).toBe(true);
    const r = await loadLatest(db, T0 + 9000);
    expect(r).toMatchObject({ recovered: true, changedAt: T0 + 5000, corrupt: false });
    expect(life(r.session)).toBe(18);
    // Saved again since (played on, or in another tab): the record is a leftover.
    await saveActive(hit(last, T0 + 9000), db, { changedAt: T0 + 9000 });
    const later = await loadLatest(db);
    expect(later.recovered).toBe(false);
    expect(life(later.session)).toBe(17);
  });

  it("an undone state is newer although its log is older", async () => {
    const s = hit(createSession(newGame()), T0 + 5000);
    await saveActive(s, db, { changedAt: T0 + 5000 });
    const undone = reduceSession(s, { type: "UNDO", now: T0 + 6000 }, { rng });
    writeLastMoment(undone.game, T0 + 6000);
    expect(life((await loadLatest(db)).session)).toBe(20);
  });

  it("restores a new game that never reached the database, not an older one", async () => {
    const first = createSession(newGame({ id: "g1" }));
    writeLastMoment(first.game, T0 + 1);
    expect((await loadLatest(db)).session?.game.id).toBe("g1");
    await saveActive(first, db, { changedAt: T0 + 1 });
    const second = newGame({ id: "g2" }, seededRng(2), T0 + 60_000);
    writeLastMoment(second, T0 + 60_000);
    expect((await loadLatest(db)).session?.game.id).toBe("g2");
    const old = newGame({ id: "g0" }, seededRng(3), T0 - 60_000);
    writeLastMoment(old, T0 + 70_000);
    expect((await loadLatest(db)).session?.game.id).toBe("g1");
  });

  it("a long game keeps the end of its log; the stored game supplies the rest", async () => {
    let s = createSession(newGame());
    const pad = "x".repeat(4000);
    for (let i = 0; i < 300; i++)
      s = reduceSession(s, { type: "LOG_NOTE", kind: "note", text: pad, now: T0 + i }, { rng });
    await saveActive(s, db, { changedAt: T0 + 300 });
    const last = hit(s, T0 + 5000);
    expect(JSON.stringify(last.game).length).toBeGreaterThan(LAST_MOMENT_MAX_CHARS);
    expect(writeLastMoment(last.game, T0 + 5000)).toBe(true);
    expect(localStorage.getItem(LAST_MOMENT_KEY)!.length).toBeLessThan(LAST_MOMENT_MAX_CHARS);
    const r = await loadLatest(db);
    expect(r.recovered).toBe(true);
    expect(r.session!.game).toEqual(last.game);
    // The missing part isn't there (another history, or no stored game): not used.
    const m = readLastMoment();
    const row = (await db.games.get(s.game.id))!;
    expect(
      newerGame(m, { ...row, game: { ...row.game, log: row.game.log.slice(0, 5) } }),
    ).toBeNull();
    expect(newerGame(m, undefined)).toBeNull();
  });

  it("gives up quietly: too large, storage full or blocked, unreadable", async () => {
    writeLastMoment(newGame(), T0);
    const huge = newGame({ seats: [{ name: "x".repeat(LAST_MOMENT_MAX_CHARS) }, { name: "B" }] });
    expect(writeLastMoment(huge, T0 + 1)).toBe(false);
    expect(readLastMoment()).toBeNull(); // no older one stays behind
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(writeLastMoment(newGame(), T0, full)).toBe(false);
    expect(writeLastMoment(newGame(), T0, null)).toBe(false);
    for (const junk of ["{", "3", '{"at":1}', '{"at":1,"game":{"id":"x","log":[]}}']) {
      localStorage.setItem(LAST_MOMENT_KEY, junk);
      expect((await loadLatest(db)).session).toBeNull();
    }
  });

  it("clearLastMoment keeps a record newer than what was saved", () => {
    writeLastMoment(newGame(), T0 + 5);
    clearLastMoment(T0 + 4);
    expect(readLastMoment()).not.toBeNull();
    clearLastMoment(T0 + 5);
    expect(readLastMoment()).toBeNull();
  });
});
