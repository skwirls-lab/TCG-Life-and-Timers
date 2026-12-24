// @req PROF-002 @req HIST-033
import { describe, expect, it } from "vitest";
import { createGame, reduce, seededRng, type Game } from "@/engine";
import { getBuiltInPreset } from "@/presets";
import { renameSeatActions, sameProfileName, type ProfileLink } from "./link";

const dana: ProfileLink = {
  profileId: "p-dana",
  profileName: "Dana",
  deckId: "d-1",
  deckName: "Atraxa",
};
const rng = seededRng(1);

const table = (): Game =>
  createGame(
    {
      preset: getBuiltInPreset("mtg.commander")!,
      players: 2,
      seats: [
        {
          name: "Dana",
          profileId: "p-dana",
          deckId: "d-1",
          deckName: "Atraxa",
          commanders: ["Atraxa, Praetors' Voice"],
        },
        { name: "Bob" },
      ],
    },
    rng,
    1,
  );
const rename = (g: Game, index: number, name: string, link?: ProfileLink | null): Game =>
  renameSeatActions(g.seats[index]!, name, link).reduce((acc, a) => reduce(acc, a, { rng }), g);

describe("a seat and its profile", () => {
  it("compares names the way history does", () => {
    expect(sameProfileName("Dana", " dana ")).toBe(true);
    expect(sameProfileName("Ann Marie", "ann   marie")).toBe(true);
    expect(sameProfileName("Dana", "Dan")).toBe(false);
    expect(sameProfileName("Dana", "")).toBe(false);
  });

  it("another name stops counting for the profile and its deck; what's on the table stays", () => {
    const g = rename(table(), 0, "Bob");
    expect(g.seats[0]).toMatchObject({ name: "Bob", commanders: ["Atraxa, Praetors' Voice"] });
    expect(g.seats[0]!.profileId).toBeUndefined();
    expect(g.seats[0]!.deckId).toBeUndefined();
    expect(g.seats[0]!.deckName).toBeUndefined();
  });

  it("capitals and spacing keep the link", () => {
    expect(rename(table(), 0, "DANA ").seats[0]).toMatchObject({
      name: "DANA",
      profileId: "p-dana",
      deckId: "d-1",
    });
  });

  it("typing the profile's name again (fixing a slip) links it back", () => {
    let g = table();
    for (const typed of ["Dan", "Da", "Dan", "Dana"]) g = rename(g, 0, typed, dana);
    expect(g.seats[0]).toMatchObject({ name: "Dana", profileId: "p-dana", deckId: "d-1" });
  });

  it("compares with the profile's own name, not with an earlier wrong one", () => {
    let g = table();
    g = reduce(g, { type: "SEAT_RENAME", seatId: g.seats[0]!.id, name: "Bob" }, { rng });
    expect(rename(g, 0, "bob", dana).seats[0]!.profileId).toBeUndefined();
    expect(rename(g, 0, "Dana", dana).seats[0]!.profileId).toBe("p-dana");
  });

  it("leaves seats without a profile alone, and ignores an empty name", () => {
    expect(renameSeatActions({ id: "s2", name: "Bob" }, "Cid")).toEqual([
      { type: "SEAT_RENAME", seatId: "s2", name: "Cid" },
    ]);
    expect(renameSeatActions({ id: "s1", name: "Dana", profileId: "p-dana" }, "  ")).toEqual([]);
  });
});
