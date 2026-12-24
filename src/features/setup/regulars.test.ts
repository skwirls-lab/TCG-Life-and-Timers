// @req PROF-001 @req PROF-002 @req PROF-010 @req HIST-033
import { describe, expect, it } from "vitest";
import { copyPreset } from "@/lib/customPresets";
import type { Deck, PlayerProfile } from "@/lib/profiles/types";
import type { GameRecord, RecordPlayer } from "@/lib/records/types";
import { getBuiltInPreset } from "@/presets";
import {
  MAX_REGULARS,
  clearSeat,
  commandersPlayed,
  dropEmptySeats,
  hasRoom,
  regularsFrom,
  seatGuest,
  seatOf,
  seatRegular,
  seatedCount,
  usualDeck,
  worthADeck,
  type Regular,
} from "./regulars";
import { setPlayers, stateForPreset, toNewGameConfig, updateSeat } from "./setupModel";

const commander = getBuiltInPreset("mtg.commander")!;
const constructed = getBuiltInPreset("mtg.constructed")!;

type P = Partial<RecordPlayer> & { name: string };
let n = 0;
function game(players: P[], o: Partial<GameRecord> = {}): GameRecord {
  n += 1;
  return {
    id: `g${n}`,
    presetId: "mtg.commander",
    primaryCounterId: "mtg.life",
    endedAt: n * 1000,
    players: players.map((p, i) => ({
      seatId: `s${i + 1}`,
      identity: p.profileId ? `p:${p.profileId}` : `n:${p.name.toLowerCase()}`,
      commanders: [],
      color: "#111111",
      ...p,
    })),
    ...o,
  } as unknown as GameRecord;
}
const profile = (id: string, name: string, o: Partial<PlayerProfile> = {}): PlayerProfile => ({
  id,
  name,
  color: "#34d399",
  contrast: false,
  updatedAt: 1,
  ...o,
});
const deck = (id: string, commanders: string[], o: Partial<Deck> = {}): Deck => ({
  id,
  profileId: "p-ann",
  name: id,
  commanders,
  updatedAt: 1,
  ...o,
});
const ann = profile("p-ann", "Ann");

describe("who usually plays", () => {
  it("the most frequent players first: profiles and plain names together", () => {
    const list = regularsFrom(
      [ann, profile("p-new", "Newbie")],
      [
        game([{ name: "Ann", profileId: "p-ann" }, { name: "Ben" }]),
        game([{ name: "ben", color: "#222222" }, { name: "Cid" }]),
        game([{ name: "Ben", color: "#333333" }, { name: "Player 2" }, { name: "Guest" }]),
        game([{ name: "Ann" }, { name: "Guest 2" }]),
      ],
    );
    expect(list.map((r) => [r.key, r.name, r.games])).toEqual([
      ["n:ben", "Ben", 3],
      ["p:p-ann", "Ann", 2],
      ["n:cid", "Cid", 1],
      ["p:p-new", "Newbie", 0],
    ]);
    expect(list[0]!.color).toBe("#333333");
    expect(list[1]!.profile).toBe(ann);
    expect(regularsFrom([], [])).toEqual([]);
    const crowd = Array.from({ length: 30 }, (_, i) => profile(`p${i}`, `P${i}`));
    expect(regularsFrom(crowd, [])).toHaveLength(MAX_REGULARS);
  });

  it("games of a deleted profile still count for the name", () => {
    const [r] = regularsFrom([], [game([{ name: "Dana", profileId: "gone" }])]);
    expect(r).toMatchObject({ key: "n:dana", name: "Dana", games: 1 });
  });
});

describe("what they play", () => {
  const records = [
    game([{ name: "Ann", profileId: "p-ann", commanders: ["Krenko"] }]),
    game([{ name: "Ann", profileId: "p-ann", commanders: ["Tymna", "Thrasios"] }]),
    game([{ name: "Ann", profileId: "p-ann", commanders: ["krenko "] }]),
    game([{ name: "Ann", profileId: "p-ann", commanders: [] }], { presetId: "mtg.constructed" }),
    game([{ name: "Ben", commanders: ["Atraxa"] }]),
    game([{ name: "Ben", commanders: ["Commander 1"] }]),
  ];
  const who = { profileId: "p-ann", name: "Ann" };

  it("commanders newest first, partners as one, only from the same kind of game", () => {
    expect(
      commandersPlayed(who, commander, records).map((c) => [c.commanders.join("+"), c.games]),
    ).toEqual([
      ["Krenko", 2],
      ["Tymna+Thrasios", 1],
    ]);
    expect(commandersPlayed({ name: "ben" }, commander, records).map((c) => c.commanders)).toEqual([
      ["Atraxa"],
    ]);
    expect(commandersPlayed(who, constructed, records)).toEqual([]);
    expect(commandersPlayed({ name: "Player 1" }, commander, records)).toEqual([]);
    // House rules copied from Commander remember Commander games.
    expect(commandersPlayed(who, copyPreset(commander), records)).toHaveLength(2);
  });

  it("offers a deck for a commander played twice that has none", () => {
    const played = commandersPlayed(who, commander, records);
    expect(worthADeck(["Krenko", ""], played, [])).toBe(true);
    expect(worthADeck(["Tymna", "Thrasios"], played, [])).toBe(false);
    expect(worthADeck(["Krenko"], played, [deck("goblins", ["Krenko"])])).toBe(false);
    expect(worthADeck([], played, [])).toBe(false);
  });

  it("brings the deck or commander of the last game, else the deck loaded last", () => {
    const goblins = deck("goblins", ["Krenko"]);
    const elves = deck("elves", ["Lathril"], { lastUsedAt: 5 });
    expect(usualDeck(who, commander, records, [elves, goblins])).toEqual({ deck: goblins });
    expect(usualDeck(who, commander, records, [elves])).toEqual({ commanders: ["krenko"] });
    expect(usualDeck(who, commander, [], [elves, goblins])).toEqual({ deck: elves });
    expect(usualDeck(who, commander, [], [goblins])).toEqual({ deck: goblins });
    expect(usualDeck(who, commander, [], [goblins, deck("two", [])])).toEqual({});
  });
});

describe("sitting down", () => {
  const face = (name: string, o: Partial<Regular> = {}): Regular => ({
    key: `n:${name.toLowerCase()}`,
    name,
    color: "#111111",
    games: 1,
    lastAt: 1,
    ...o,
  });
  const names = (s: { seats: { name: string }[] }) => s.seats.map((x) => x.name);

  it("fills the seats in the order people are tapped, with their deck", () => {
    let s = stateForPreset(commander, undefined);
    s = seatRegular(s, commander, face("Ben"), { commanders: ["Atraxa"] }, 6);
    s = seatRegular(
      s,
      commander,
      face("Ann", { profile: ann }),
      { deck: deck("d1", ["Krenko"]) },
      6,
    );
    expect(names(s)).toEqual(["Ben", "Ann", "", ""]);
    expect(s.seats[0]).toMatchObject({ color: "#111111", commanders: ["Atraxa"] });
    expect(toNewGameConfig(s, commander).seats![1]).toMatchObject({
      name: "Ann",
      profileId: "p-ann",
      deckId: "d1",
      commanders: ["Krenko"],
    });
    expect(seatOf(s, face("ANN"))).toBe(1);
    expect(seatedCount(s)).toBe(2);
  });

  it("a second tap frees the seat; the others move up", () => {
    let s = stateForPreset(commander, undefined);
    for (const x of ["Ann", "Ben", "Cid"]) s = seatRegular(s, commander, face(x), {}, 6);
    s = clearSeat(s, commander, 0);
    expect(names(s)).toEqual(["Ben", "Cid", "", ""]);
    expect(new Set(s.seats.map((x) => x.key)).size).toBe(4);
    expect(clearSeat(s, commander, 9)).toBe(s);
  });

  it("a fifth player adds a seat, and takes it along again", () => {
    let s = stateForPreset(commander, undefined);
    for (const x of ["A", "B", "C", "D", "E"]) s = seatRegular(s, commander, face(x), {}, 5);
    expect(s.players).toBe(5);
    expect(hasRoom(s, 5)).toBe(false);
    expect(seatRegular(s, commander, face("F"), {}, 5)).toBe(s);
    s = clearSeat(s, commander, 1);
    expect(names(s)).toEqual(["A", "C", "D", "E"]);
    expect(s.players).toBe(4);
    expect(clearSeat(s, commander, 0).players).toBe(4);
  });

  it("two people get two colours; guests are numbered", () => {
    let s = updateSeat(stateForPreset(commander, undefined), 1, { color: "#111111" });
    const free = s.seats[0]!.color;
    // An empty seat gives its colour up…
    s = seatRegular(s, commander, face("Ann"), {}, 6);
    expect(s.seats.slice(0, 2).map((x) => x.color)).toEqual(["#111111", free]);
    // …somebody who sits there already doesn't, whatever the next one's profile says.
    const pink = { ...ann, id: "p2", name: "Pia", color: "#111111" };
    const both = seatRegular(s, commander, face("Pia", { profile: pink }), {}, 6);
    expect(both.seats.slice(0, 2).map((x) => x.color)).toEqual(["#111111", free]);
    s = seatGuest(s, commander, "Guest", 6);
    s = seatGuest(s, commander, "Guest", 6);
    expect(names(s)).toEqual(["Ann", "Guest", "Guest 2", ""]);
  });

  it("“just these” takes the empty seats away, down to the game's minimum", () => {
    let s = stateForPreset(commander, undefined);
    for (const x of ["Ann", "Ben", "Cid"]) s = seatRegular(s, commander, face(x), {}, 6);
    s = dropEmptySeats(clearSeat(s, commander, 0), commander);
    expect(names(s)).toEqual(["Ben", "Cid"]);
    expect(s).toMatchObject({ players: 2, tableSize: 2 });
    const one = seatRegular(stateForPreset(commander, undefined), commander, face("Ann"), {}, 6);
    expect(names(dropEmptySeats(one, commander))).toEqual(["Ann", ""]);
    expect(setPlayers(s, commander, 3).players).toBe(3);
  });
});
