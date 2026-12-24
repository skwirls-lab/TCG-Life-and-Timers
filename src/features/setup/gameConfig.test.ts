import { afterEach, describe, expect, it } from "vitest";
import { createGame, reduce, seededRng, type Game, type GameAction } from "@/engine";
import { deleteCustomPreset, duplicateBuiltIn } from "@/lib/customPresets";
import { TcgDb } from "@/lib/db";
import { getBuiltInPreset } from "@/presets";
import {
  LAST_CONFIG_KEY,
  configFromGame,
  fromStoredConfig,
  fromStoredConfigAsync,
  loadLastConfig,
  loadQuickStart,
  quickStartConfig,
  saveLastConfig,
  seatsFromGame,
  toStoredConfig,
} from "./gameConfig";

const commander = getBuiltInPreset("mtg.commander")!;
let dbs: TcgDb[] = [];
const freshDb = () => {
  const db = new TcgDb(`shell-config-${Math.random()}`);
  dbs.push(db);
  return db;
};

afterEach(async () => {
  for (const db of dbs) await db.delete();
  dbs = [];
});

describe("last game config", () => {
  // @req GAME-001
  it("round-trips a config without the preset snapshot", () => {
    const stored = toStoredConfig({
      id: "x",
      preset: commander,
      players: 3,
      seats: [{ id: "s9", name: "Conner", color: "#fff", commanders: [] }, { name: "JP" }, {}],
      startOverrides: { "mtg.life": 30 },
      firstSeatId: "s9",
    });
    expect(stored).toEqual({
      presetId: "mtg.commander",
      players: 3,
      seats: [{ name: "Conner", color: "#fff" }, { name: "JP" }, {}],
      startOverrides: { "mtg.life": 30 },
    });
    const back = fromStoredConfig(stored)!;
    expect(back.preset).toBe(commander);
    expect(back.players).toBe(3);
    expect(back.startOverrides).toEqual({ "mtg.life": 30 });
  });

  it("rejects invalid rows, unknown presets and out-of-range player counts", () => {
    expect(fromStoredConfig({ nope: 1 })).toBeNull();
    expect(fromStoredConfig({ presetId: "nope" })).toBeNull();
    expect(fromStoredConfig({ presetId: "mtg.limited", players: 4 })).toBeNull();
  });

  // @req GAME-001
  it("persists the last config in the kv table", async () => {
    const db = freshDb();
    expect(await loadLastConfig(db)).toBeNull();
    await saveLastConfig({ preset: commander, players: 4, seats: [{ name: "A" }] }, db);
    expect((await db.kv.get(LAST_CONFIG_KEY))?.value).toMatchObject({ presetId: "mtg.commander" });
    const c = await loadLastConfig(db);
    expect(c?.preset.id).toBe("mtg.commander");
    expect(c?.seats?.[0]?.name).toBe("A");
  });

  // @req GAME-001 @req CUS-001
  it("quick start resolves a custom preset from the same db (async lookup)", async () => {
    const db = freshDb();
    const custom = await duplicateBuiltIn("mtg.commander", { db });
    expect(custom.id.startsWith("custom.")).toBe(true);
    await saveLastConfig(
      {
        preset: custom,
        players: 3,
        seats: [{ name: "A" }],
        perSeatStart: { s2: { "mtg.life": 30 } },
      },
      db,
    );
    const c = await loadLastConfig(db);
    expect(c?.preset.id).toBe(custom.id);
    expect(c?.players).toBe(3);
    expect(c?.perSeatStart).toEqual({ s2: { "mtg.life": 30 } });
    // the sync built-in lookup can't see it
    expect(fromStoredConfig((await db.kv.get(LAST_CONFIG_KEY))!.value)).toBeNull();
    expect(
      await fromStoredConfigAsync({ presetId: "mtg.commander" }, () => Promise.resolve(commander)),
    ).toMatchObject({ players: 4 });
    expect(await fromStoredConfigAsync({ presetId: "x" }, () => Promise.reject(new Error()))).toBe(
      null,
    );
    expect(await fromStoredConfigAsync({ bad: true })).toBeNull();
    // a deleted custom preset → no quick start
    await deleteCustomPreset(custom.id, db);
    expect(await loadLastConfig(db)).toBeNull();
  });

  // @req GAME-010
  it("keeps seats (names, art, colors, commanders) when re-creating from a game", () => {
    const g = createGame(
      {
        preset: commander,
        players: 2,
        seats: [
          { name: "Conner", commanders: ["Atraxa"], art: { kind: "gradient", value: "g1" } },
          { name: "Josh", contrast: true },
        ],
        startOverrides: { "mtg.life": 30 },
      },
      seededRng(2),
      1,
    );
    const seats = seatsFromGame(g);
    expect(seats[0]).toMatchObject({ name: "Conner", commanders: ["Atraxa"], id: g.seats[0]!.id });
    expect(seats[0]!.art).toEqual({ kind: "gradient", value: "g1" });
    expect(seats[1]).toMatchObject({ name: "Josh", contrast: true });
    const cfg = configFromGame(g);
    expect(cfg.players).toBe(2);
    expect(cfg.startOverrides).toEqual({ "mtg.life": 30 });
    const again = createGame(cfg, seededRng(3), 2);
    expect(again.seats.map((s) => s.name)).toEqual(["Conner", "Josh"]);
  });
});

describe("quick start: same as last game", () => {
  const rng = seededRng(4);
  const play = (g: Game, ...actions: GameAction[]) =>
    actions.reduce((acc, a) => reduce(acc, a, { rng }), g);
  /** Four strangers sat down; names, a commander, a deck and house rules came during the game. */
  const lastGame = () =>
    play(
      createGame({ preset: commander, players: 4, timer: { mode: "bank" } }, rng, 1),
      { type: "SEAT_SET_PROFILE", seatId: "s1", profileId: "p1", name: "Ann", deckId: "d1" },
      { type: "SEAT_SET_COMMANDERS", seatId: "s1", commanders: ["Atraxa"] },
      { type: "SEAT_RENAME", seatId: "s2", name: "Ben" },
      { type: "SEAT_SET_COLOR", seatId: "s2", color: "#123456" },
      { type: "SEAT_REORDER", order: ["s2", "s1", "s3", "s4"], now: 3 },
    );

  // @req GAME-001
  it("starts what was really played: names, commanders, colours, decks and order at the end", () => {
    const next = createGame(quickStartConfig(lastGame()), rng, 2);
    expect(next.seats.map((s) => [s.id, s.name])).toEqual([
      ["s1", "Ben"],
      ["s2", "Ann"],
      ["s3", "Player 3"],
      ["s4", "Player 4"],
    ]);
    expect(next.seats[0]!.color).toBe("#123456");
    expect(next.seats[1]).toMatchObject({
      profileId: "p1",
      deckId: "d1",
      commanders: ["Atraxa"],
      eliminated: false,
    });
    expect(next.timer.mode).toBe("bank");
  });

  it("values stored per seat follow their player; the last loser is known", () => {
    let g: Game = {
      ...lastGame(),
      perSeatStart: { s1: { "mtg.life": 50 } },
      options: { ...lastGame().options, firstPlayerRule: "loser" },
    };
    g = { ...g, timer: { ...g.timer, config: { ...g.timer.config, seatExtraMs: { s2: 60_000 } } } };
    for (const seatId of ["s1", "s3", "s4"]) g = play(g, { type: "CONCEDE", seatId, now: 5 });
    expect(g.status).toBe("ended");
    const cfg = quickStartConfig(g);
    expect(cfg.perSeatStart).toEqual({ s2: { "mtg.life": 50 } });
    expect(cfg.timer?.seatExtraMs).toEqual({ s1: 60_000 });
    expect(cfg.previousResult).toEqual({ winners: ["s1"], firstEliminated: "s2" });
    expect(createGame(cfg, rng, 9).turn.firstSeat).toBe("s2");
  });

  it("a round timer that was turned off stays off", () => {
    const pokemon = getBuiltInPreset("pokemon.standard")!;
    const g = createGame({ preset: pokemon, timer: { match: undefined } }, rng, 1);
    expect(g.timer.match).toBeUndefined();
    expect(createGame(quickStartConfig(g), rng, 2).timer.match).toBeUndefined();
  });

  // @req CUS-001
  it("uses the current game type, the game's own copy when that is gone, the stored config without a game", async () => {
    const db = freshDb();
    const custom = await duplicateBuiltIn("mtg.commander", { db });
    const g = createGame({ preset: { ...custom, name: "Old name" }, players: 3 }, rng, 1);
    expect((await loadQuickStart(g, db))?.preset.name).toBe(custom.name);
    await deleteCustomPreset(custom.id, db);
    expect((await loadQuickStart(g, db))?.preset.name).toBe("Old name");
    expect(await loadQuickStart(null, db)).toBeNull();
    await saveLastConfig({ preset: commander, players: 2 }, db);
    expect((await loadQuickStart(undefined, db))?.players).toBe(2);
  });
});
