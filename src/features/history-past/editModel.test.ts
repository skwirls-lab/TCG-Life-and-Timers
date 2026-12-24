import { describe, expect, it } from "vitest";
import { createGame, reduce, seededRng, type Game } from "@/engine";
import { applyEdit, buildRecord, correctedGame, outcomeOf, type GameRecord } from "@/lib/records";
import { playerRows, deckRows } from "@/lib/stats";
import { getBuiltInPreset } from "@/presets";
import { buildEdit, editResult, editSeats, pickPerson, typeName } from "./editModel";

const T0 = 1_760_000_000_000;

/** Dana (profile, deck) beats Josh and Kim. */
function played(): { game: Game; record: GameRecord } {
  const rng = seededRng(1);
  let game = createGame(
    {
      preset: getBuiltInPreset("mtg.commander")!,
      players: 3,
      seats: [
        {
          id: "s1",
          name: "Dana",
          profileId: "dana",
          deckId: "krenko",
          deckName: "Goblins",
          commanders: ["Krenko, Mob Boss"],
        },
        { id: "s2", name: "Josh", commanders: ["Atraxa, Praetors' Voice"] },
        { id: "s3", name: "Kim" },
      ],
    },
    rng,
    T0,
  );
  for (const [i, seatId] of ["s2", "s3"].entries())
    game = reduce(game, { type: "ELIMINATE", seatId, now: T0 + 60_000 * (i + 1) } as never, {
      rng,
    });
  return { game, record: buildRecord(game, { now: T0 + 200_000, decision: { kind: "auto" } }) };
}

const apply = (r: GameRecord, edit: ReturnType<typeof buildEdit>) => applyEdit(r, edit!, T0 + 1);
const row = (r: GameRecord, identity: string) =>
  playerRows([r], { includeDefaultNames: true }).find((x) => x.identity === identity);

describe("Edit game (HIST-035)", () => {
  it("changes nothing when nothing changed", () => {
    const { record } = played();
    expect(editResult(record)).toBe("s1");
    expect(buildEdit(record, editSeats(record), "s1")).toBeNull();
  });

  // Owner review 4.2: Bob sat at the seat loaded with Dana's profile.
  it("another name takes the win away from the profile and its deck", () => {
    const { record } = played();
    const seats = typeName(editSeats(record), 0, "Bob", undefined);
    expect(seats[0]).toMatchObject({ name: "Bob", deckName: "Goblins" });
    expect(seats[0]!.profileId).toBeUndefined();
    const after = apply(record, buildEdit(record, seats, "s1"));
    expect(row(after, "n:bob")).toMatchObject({ games: 1, wins: 1 });
    expect(row(after, "p:dana")).toBeUndefined();
    expect(deckRows([after]).map((d) => d.key)).not.toContain("d:krenko");
    expect(after.players[0]!.commanders).toEqual(["Krenko, Mob Boss"]);
    expect(after.edited).toBe(true);
  });

  it("the same rule holds for a bare name change (the end-of-game fix)", () => {
    const { record } = played();
    const other = applyEdit(record, { names: { s1: "Bob" } }, T0 + 1).players[0]!;
    expect(other).toMatchObject({ name: "Bob", identity: "n:bob" });
    expect(other.profileId).toBeUndefined();
    expect(other.deckId).toBeUndefined();
    // Only written differently: still Dana.
    const same = applyEdit(record, { names: { s1: " dana  " } }, T0 + 1).players[0]!;
    expect(same).toMatchObject({ name: "dana", identity: "p:dana", deckId: "krenko" });
  });

  it("a name that has a profile counts for that profile", () => {
    const { record } = played();
    const seats = typeName(editSeats(record), 1, "Alex", "alex");
    const after = apply(record, buildEdit(record, seats, "s2"));
    expect(row(after, "p:alex")).toMatchObject({ wins: 1, losses: 0 });
    expect(row(after, "p:dana")).toMatchObject({ wins: 0, losses: 1 });
    expect(after.winners).toEqual(["s2"]);
  });

  it("picking somebody who sits elsewhere swaps the two people and their decks", () => {
    const { record } = played();
    const seats = pickPerson(editSeats(record), 0, { name: "Josh" });
    expect(seats.map((s) => s.name)).toEqual(["Josh", "Dana", "Kim"]);
    expect(seats[1]).toMatchObject({ seatId: "s2", profileId: "dana", deckId: "krenko" });
    const after = apply(record, buildEdit(record, seats, "s1"));
    expect(row(after, "n:josh")).toMatchObject({ wins: 1 });
    expect(row(after, "p:dana")).toMatchObject({ wins: 0, losses: 1 });
    expect(after.players[1]).toMatchObject({ deckId: "krenko", place: 3 });
  });

  it("stores a deck, a commander and a draw", () => {
    const { record } = played();
    const seats = editSeats(record);
    seats[2] = { ...seats[2]!, commanders: ["Kaalia of the Vast", ""], deckName: " Angels " };
    const after = apply(record, buildEdit(record, seats, "draw"));
    expect(after.players[2]).toMatchObject({
      deckName: "Angels",
      commanders: ["Kaalia of the Vast"],
    });
    expect(after.outcome).toBe("draw");
    expect(after.winners).toEqual([]);
    expect(row(after, "p:dana")).toMatchObject({ wins: 0, losses: 0, draws: 1, winPct: null });
  });

  it("a draw says so in the seats, also with one player left standing (that is all that syncs)", () => {
    const { record } = played();
    const draw = apply(record, buildEdit(record, editSeats(record), "draw"));
    expect(draw.seats.map((s) => s.place)).toEqual([1, 3, 1]); // Dana and the last one out
    expect(outcomeOf(draw.seats)).toBe("draw");
    const none = apply(draw, buildEdit(draw, editSeats(draw), "none"));
    expect(outcomeOf(none.seats)).toBe("none");
  });

  it("keeps two winners unless another result is picked", () => {
    const { record } = played();
    const team = applyEdit(record, { winners: ["s1", "s2"] }, T0 + 1);
    expect(editResult(team)).toBe("same");
    const seats = typeName(editSeats(team), 2, "Kimberly", undefined);
    expect(buildEdit(team, seats, "same")).not.toHaveProperty("winners");
    expect(buildEdit(team, seats, "s3")).toMatchObject({ winners: ["s3"] });
  });

  it("an empty name keeps the old one", () => {
    const { record } = played();
    const seats = typeName(editSeats(record), 1, "  ", undefined);
    expect(buildEdit(record, seats, "s1")).toBeNull();
  });
});

describe("correctedGame", () => {
  it("shows the corrected players in the stored game; an unedited one is left alone", () => {
    const { game, record } = played();
    expect(correctedGame(game, record)).toBe(game);
    const seats = typeName(editSeats(record), 0, "Bob", undefined);
    const after = apply(record, buildEdit(record, seats, "s1"));
    const fixed = correctedGame(game, after);
    expect(fixed.seats[0]).toMatchObject({ id: "s1", name: "Bob", deckName: "Goblins" });
    expect(fixed.seats[0]!.profileId).toBeUndefined();
    expect(fixed.seats[1]).toEqual(game.seats[1]);
    expect(fixed.log).toBe(game.log);
  });
});
