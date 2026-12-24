// @req HIST-003 @req HIST-008 @req HIST-031 @req HIST-032
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGame, createSession, seededRng } from "@/engine";
import { saveActive, TcgDb } from "@/lib/db";
import { listRecords, updateRecord } from "@/lib/records";
import { getBuiltInPreset } from "@/presets";
import { configureGameStore, flushAutosave, resetGameStore, useGameStore } from "./gameStore";
import {
  configureRecordKeeper,
  finalizeBeforeReset,
  historyVisible,
  markHandled,
  recordKeeperIdle,
  resaveEnded,
  startRecordKeeper,
  stopRecordKeeper,
} from "./recordKeeper";

type Input = Parameters<ReturnType<typeof useGameStore.getState>["dispatch"]>[0];

const T0 = Date.UTC(2026, 9, 1, 18);
let clock = T0;
let db: TcgDb;
let n = 0;

function newGame(names = ["Ana", "Ben", "Cy"]) {
  return useGameStore.getState().newGame({
    preset: getBuiltInPreset("mtg.commander")!,
    seats: names.map((name) => ({ name })),
  });
}

function act(...actions: Input[]) {
  for (const a of actions) {
    clock += 10_000;
    useGameStore.getState().dispatch(a);
  }
}

const seat = (i: number) => useGameStore.getState().session!.game.seats[i]!.id;
const lifeLoss = (i: number, delta = -40): Input => ({
  type: "COUNTER_ADD",
  counterId: "mtg.life",
  seatId: seat(i),
  delta,
});

beforeEach(() => {
  db = new TcgDb(`keeper-${Date.now()}-${n++}`);
  clock = T0;
  configureGameStore({ now: () => clock, rng: seededRng(5), db: () => db, autosaveMs: 100_000 });
  configureRecordKeeper({ now: () => clock, db: () => db, plainLog: true });
});

afterEach(async () => {
  stopRecordKeeper();
  await recordKeeperIdle();
  resetGameStore();
  configureRecordKeeper();
  db.close();
  await db.delete();
});

describe("record keeper", () => {
  // @req HIST-003
  it("saves a record when the game ends (once, also after a reload)", async () => {
    startRecordKeeper(useGameStore);
    expect(startRecordKeeper(useGameStore)).toBe(startRecordKeeper(useGameStore));
    newGame();
    act(lifeLoss(1));
    act(lifeLoss(2));
    expect(useGameStore.getState().session!.game.status).toBe("ended");
    await recordKeeperIdle();
    let list = await listRecords({ db });
    expect(list).toHaveLength(1);
    expect(list[0]!.winners).toEqual([seat(0)]);
    expect(list[0]!.log?.startsWith("{")).toBe(true);
    // A restore of the same ended game (keeper restarted) keeps the single record.
    stopRecordKeeper();
    startRecordKeeper(useGameStore);
    await recordKeeperIdle();
    list = await listRecords({ db });
    expect(list).toHaveLength(1);
    // Undo the end, play on, end again → the record is replaced with the new ending.
    act({ type: "UNDO" } as Input);
    expect(useGameStore.getState().session!.game.status).not.toBe("ended");
    act(lifeLoss(2));
    await recordKeeperIdle();
    list = await listRecords({ db });
    expect(list).toHaveLength(1);
    expect(list[0]!.endedAt).toBe(clock);
  });

  // @req GAME-014 @req HIST-003
  it("updates the record when the result changes after the end (double knock-out, correction)", async () => {
    startRecordKeeper(useGameStore);
    newGame(["Ana", "Ben"]);
    const only = async () => {
      await recordKeeperIdle();
      const list = await listRecords({ db });
      expect(list).toHaveLength(1);
      return list[0]!;
    };
    act(lifeLoss(0));
    expect((await only()).winners).toEqual([seat(1)]);
    act(lifeLoss(1));
    expect(await only()).toMatchObject({ winners: [], outcome: "draw" });
    act({ type: "END_GAME", winners: [seat(0)] } as Input);
    expect(await only()).toMatchObject({ winners: [seat(0)], outcome: "win" });
    act({ type: "DRAW" } as Input);
    expect(await only()).toMatchObject({ winners: [], outcome: "draw" });
    // Other changes to an ended game leave the saved record alone.
    const before = await only();
    act(lifeLoss(0, -1));
    expect(await only()).toEqual(before);
  });

  // @req GAME-014
  it("follows names and commanders filled in on the end-of-game screen", async () => {
    startRecordKeeper(useGameStore);
    newGame(["Ana", "Player 2"]);
    act(lifeLoss(0));
    await recordKeeperIdle();
    const before = useGameStore.getState().session!.game;
    act(
      { type: "SEAT_RENAME", seatId: seat(1), name: "Dana" },
      { type: "SEAT_SET_COMMANDERS", seatId: seat(1), commanders: ["Krenko, Mob Boss"] },
    );
    resaveEnded(before, useGameStore.getState().session!.game);
    await recordKeeperIdle();
    const list = await listRecords({ db });
    expect(list).toHaveLength(1);
    const dana = list[0]!.players.find((p) => p.seatId === seat(1))!;
    expect(dana).toMatchObject({ name: "Dana", commanders: ["Krenko, Mob Boss"] });
    expect(list[0]!.winners).toEqual([seat(1)]);
    // A running game is none of its business.
    newGame();
    const running = useGameStore.getState().session!.game;
    resaveEnded(running, running);
    await recordKeeperIdle();
    expect(await listRecords({ db })).toHaveLength(1);
  });

  // @req GAME-014 @req HIST-035
  it("keeps what was corrected in History when the end-of-game screen changes something else", async () => {
    startRecordKeeper(useGameStore);
    newGame(["Ana", "Player 2"]);
    act(lifeLoss(0));
    await recordKeeperIdle();
    const [saved] = await listRecords({ db });
    await updateRecord(saved!.id, { names: { [seat(0)]: "Anabel" } }, { db });
    const before = useGameStore.getState().session!.game;
    act({ type: "SEAT_RENAME", seatId: seat(1), name: "Dana" });
    resaveEnded(before, useGameStore.getState().session!.game);
    act({ type: "END_GAME", winners: [seat(0)] } as Input);
    await recordKeeperIdle();
    const [now] = await listRecords({ db });
    expect(now!.players.map((p) => p.name)).toEqual(["Anabel", "Dana"]);
    expect(now).toMatchObject({ winners: [seat(0)], outcome: "win", edited: true });
    act({ type: "DRAW" } as Input);
    await recordKeeperIdle();
    const [drawn] = await listRecords({ db });
    expect(drawn).toMatchObject({ winners: [], outcome: "draw" });
    expect(drawn!.players.map((p) => p.name)).toEqual(["Anabel", "Dana"]);
  });

  // @req HIST-032
  it("saves an unfinished game replaced without the Who-won flow; discards trivial ones", async () => {
    startRecordKeeper(useGameStore);
    newGame();
    act(lifeLoss(0, -3), lifeLoss(1, -2));
    act({ type: "RESET_GAME" } as Input);
    await recordKeeperIdle();
    let list = await listRecords({ db });
    expect(list).toHaveLength(1);
    expect(list[0]!.outcome).toBe("none");
    // Trivial game replaced → nothing saved.
    newGame();
    await recordKeeperIdle();
    list = await listRecords({ db });
    expect(list).toHaveLength(1);
  });

  // @req REL-001 @req HIST-031
  it("a game another tab replaced is not recorded again here", async () => {
    startRecordKeeper(useGameStore);
    newGame();
    act(lifeLoss(0, -3), lifeLoss(1, -2), lifeLoss(2, -1));
    await flushAutosave();
    const theirs = createGame(
      { preset: getBuiltInPreset("mtg.commander")! },
      seededRng(8),
      clock + 1000,
    );
    await saveActive(createSession(theirs), db, { takeOver: true, changedAt: clock + 1000 });
    clock += 5000;
    await useGameStore.getState().takeOverHere();
    expect(useGameStore.getState().session!.game.id).toBe(theirs.id);
    await recordKeeperIdle();
    expect(await listRecords({ db })).toHaveLength(0);
  });

  // @req HIST-031
  it("finalizeBeforeReset saves the decision and stops the keeper from saving again", async () => {
    startRecordKeeper(useGameStore);
    newGame();
    act(lifeLoss(0, -3), lifeLoss(1, -2), lifeLoss(2, -1));
    const game = useGameStore.getState().session!.game;
    const rec = await finalizeBeforeReset(game, { kind: "winners", seatIds: [seat(1)] });
    expect(rec?.winners).toEqual([seat(1)]);
    act({ type: "RESET_GAME" } as Input);
    await recordKeeperIdle();
    const list = await listRecords({ db });
    expect(list).toHaveLength(1);
    expect(list[0]!.winners).toEqual([game.seats[1]!.id]);
  });

  it("does not save for 'Don't save', trivial auto, or history off", async () => {
    startRecordKeeper(useGameStore);
    newGame();
    act(lifeLoss(0, -3), lifeLoss(1, -2), lifeLoss(2, -1));
    expect(
      await finalizeBeforeReset(useGameStore.getState().session!.game, { kind: "discard" }),
    ).toBeNull();
    act({ type: "RESET_GAME" } as Input);
    expect(
      await finalizeBeforeReset(useGameStore.getState().session!.game, { kind: "auto" }),
    ).toBeNull();
    // History off: neither the end nor a replacement is recorded (HIST-008).
    newGame();
    act({ type: "SET_OPTION", key: "historyEnabled", value: false } as Input);
    expect(historyVisible({}, useGameStore.getState().session!.game)).toBe(false);
    act(lifeLoss(1), lifeLoss(2));
    expect(useGameStore.getState().session!.game.status).toBe("ended");
    newGame();
    act(lifeLoss(0, -3));
    act({ type: "SET_OPTION", key: "historyEnabled", value: false } as Input);
    expect(
      await finalizeBeforeReset(useGameStore.getState().session!.game, { kind: "none" }),
    ).toBeNull();
    newGame();
    await recordKeeperIdle();
    expect(await listRecords({ db })).toHaveLength(0);
  });

  it("skips games marked as handled and saves an ended game present at start", async () => {
    newGame();
    act(lifeLoss(1), lifeLoss(2));
    startRecordKeeper(useGameStore);
    await recordKeeperIdle();
    expect(await listRecords({ db })).toHaveLength(1);
    newGame();
    act(lifeLoss(0, -3));
    markHandled(useGameStore.getState().session!.game.id);
    newGame();
    await recordKeeperIdle();
    expect(await listRecords({ db })).toHaveLength(1);
  });
});
