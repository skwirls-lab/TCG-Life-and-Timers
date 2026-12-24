// @req PROF-002 @req PROF-010 @req ART-008 @req SET-012
import { afterEach, describe, expect, it } from "vitest";
import { getBuiltInPreset } from "@/presets";
import { getPresetDefaults, rememberPresetOption } from "@/state/presetDefaults";
import type { Deck, PlayerProfile } from "@/lib/profiles/types";
import { closeArtDbs, freshArtDb } from "../../../tests/unit/helpers/art";
import {
  applyProfile,
  commanderArtDefault,
  seatLink,
  stateForPreset,
  switchGame,
  toNewGameConfig,
  unlinkSeat,
  updateSeat,
} from "./setupModel";

const commander = getBuiltInPreset("mtg.commander")!;
const constructed = getBuiltInPreset("mtg.constructed")!;

const profile: PlayerProfile = {
  id: "p1",
  name: "JP",
  color: "#34d399",
  contrast: true,
  art: { kind: "solid", value: "#123" },
  updatedAt: 1,
};
const deck: Deck = {
  id: "d1",
  profileId: "p1",
  name: "Atraxa",
  commanders: ["Atraxa, Praetors' Voice"],
  art: { kind: "scryfall", value: "https://cards.scryfall.io/art_crop/a.jpg", cardName: "Atraxa" },
  updatedAt: 1,
};

afterEach(closeArtDbs);

describe("setup: loading profiles (same path as the seat menu)", () => {
  // @req PROF-002 @req PROF-010
  it("applies name, color, contrast, commanders and tagged deck > profile art", () => {
    const s = stateForPreset(commander, undefined);
    const withDeck = applyProfile(s, 0, { profile, deck });
    expect(withDeck.seats[0]).toMatchObject({
      name: "JP",
      color: "#34d399",
      contrast: true,
      profileId: "p1",
      deckId: "d1",
      deckName: "Atraxa",
      commanders: ["Atraxa, Praetors' Voice"],
      art: { ...deck.art, origin: "deck" },
    });
    // switching to the profile alone keeps no deck and uses the profile's art
    const profileOnly = applyProfile(withDeck, 0, { profile });
    expect(profileOnly.seats[0]).toMatchObject({
      commanders: [],
      art: { kind: "solid", value: "#123", origin: "profile" },
    });
    expect(profileOnly.seats[0]!.deckId).toBeUndefined();
    // a profile without art clears automatic art, but never art set on the seat by hand
    const bare = { ...profile, art: undefined };
    expect(applyProfile(profileOnly, 0, { profile: bare }).seats[0]!.art).toBeUndefined();
    const byHand = updateSeat(s, 1, { art: { kind: "gradient", value: "g" } });
    expect(applyProfile(byHand, 1, { profile: bare }).seats[1]!.art).toEqual({
      kind: "gradient",
      value: "g",
    });
    // the engine config carries the tagged art
    expect(toNewGameConfig(withDeck, commander).seats?.[0]?.art?.origin).toBe("deck");
  });
});

describe("setup: who a seat counts for", () => {
  const load = (withDeck = true) =>
    applyProfile(
      stateForPreset(commander, undefined),
      0,
      withDeck ? { profile, deck: { ...deck, presetId: "mtg.commander" } } : { profile },
      commander,
    );
  const seatIn = (s: ReturnType<typeof load>, preset = commander) =>
    toNewGameConfig(s, preset).seats![0]!;

  // @req PROF-002 @req HIST-033
  it("another name stops counting for the profile and its deck, and loses their background", () => {
    const bob = updateSeat(load(), 0, { name: "Bob" });
    expect(seatLink(bob.seats[0]!, commander)).toEqual({});
    const seat = seatIn(bob);
    expect(seat).toMatchObject({ name: "Bob", commanders: ["Atraxa, Praetors' Voice"] });
    expect(seat.profileId).toBeUndefined();
    expect(seat.deckId).toBeUndefined();
    expect(seat.art).toBeUndefined();
    // Capitals and spacing are the same person; so is the name typed again.
    expect(seatIn(updateSeat(bob, 0, { name: " jp " }))).toMatchObject({
      profileId: "p1",
      deckId: "d1",
    });
    // No name at all becomes "Player 1", who isn't JP either.
    expect(seatIn(updateSeat(load(), 0, { name: "" })).profileId).toBeUndefined();
  });

  it("the chip's × keeps the name, colour and commander", () => {
    const s = unlinkSeat(load(), 0);
    expect(seatIn(s)).toMatchObject({
      name: "JP",
      color: "#34d399",
      commanders: ["Atraxa, Praetors' Voice"],
    });
    expect(seatIn(s).profileId).toBeUndefined();
    expect(seatIn(s).deckName).toBeUndefined();
  });

  // @req PROF-010
  it("a profile without a deck keeps the commander somebody typed", () => {
    let s = updateSeat(stateForPreset(commander, undefined), 0, { commanders: ["Krenko"] });
    s = applyProfile(s, 0, { profile }, commander);
    expect(s.seats[0]!.commanders).toEqual(["Krenko"]);
    // One that came with a deck goes with the deck…
    expect(applyProfile(load(), 0, { profile }, commander).seats[0]!.commanders).toEqual([]);
    // …unless it was typed over.
    const typed = updateSeat(load(), 0, { commanders: ["Krenko"] });
    expect(applyProfile(typed, 0, { profile }, commander).seats[0]!.commanders).toEqual(["Krenko"]);
  });

  it("the deck only counts with its commander and its kind of game", () => {
    const other = updateSeat(load(), 0, { commanders: ["Krenko"] });
    expect(seatLink(other.seats[0]!, commander)).toEqual({ profileId: "p1" });
    const partner = updateSeat(load(), 0, { commanders: ["Atraxa, Praetors' Voice", "Partner"] });
    expect(seatLink(partner.seats[0]!, commander).deckId).toBe("d1");
    const away = switchGame(load(), constructed, undefined);
    expect(seatIn(away, constructed)).toMatchObject({ name: "JP", profileId: "p1" });
    expect(seatIn(away, constructed).deckId).toBeUndefined();
    expect(seatIn(switchGame(away, commander, undefined)).deckId).toBe("d1");
  });
});

describe('setup: "Set seat backgrounds to commanders"', () => {
  // @req PROF-010 @req ART-008
  it("defaults on for commander presets, off elsewhere, and follows stored defaults", () => {
    expect(commanderArtDefault(commander, undefined)).toBe(true);
    expect(commanderArtDefault(constructed, undefined)).toBe(false);
    expect(commanderArtDefault(commander, { options: { commanderArt: false } })).toBe(false);
    expect(stateForPreset(commander, undefined).commanderArt).toBe(true);
  });

  it("writes the option to the new game only when it isn't the default", () => {
    const on = stateForPreset(commander, undefined);
    expect(toNewGameConfig(on, commander).options?.commanderArt).toBeUndefined();
    const off = { ...on, commanderArt: false };
    expect(toNewGameConfig(off, commander).options?.commanderArt).toBe(false);
    // turning it back on over a stored "off" default must win
    const stored = stateForPreset(commander, { options: { commanderArt: false } });
    expect(
      toNewGameConfig({ ...stored, commanderArt: true }, commander).options?.commanderArt,
    ).toBe(true);
    expect(toNewGameConfig(stored, commander).options?.commanderArt).toBe(false);
    // never for presets without commanders
    const c = stateForPreset(constructed, undefined);
    expect(toNewGameConfig({ ...c, commanderArt: false }, constructed).options).not.toHaveProperty(
      "commanderArt",
    );
  });

  // @req SET-012
  it("is remembered as a preset default without touching the other stored defaults", async () => {
    const db = freshArtDb();
    await rememberPresetOption("mtg.commander", "commanderArt", false, db);
    expect(await getPresetDefaults("mtg.commander", db)).toEqual({
      options: { commanderArt: false },
    });
    await rememberPresetOption("mtg.commander", "partnersAllowed", false, db);
    await rememberPresetOption("mtg.commander", "commanderArt", true, db);
    expect((await getPresetDefaults("mtg.commander", db))?.options).toEqual({
      commanderArt: true,
      partnersAllowed: false,
    });
  });
});
