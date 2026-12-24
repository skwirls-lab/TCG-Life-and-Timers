// @req PROF-010 @req CUS-001
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { duplicateBuiltIn, deleteCustomPreset } from "@/lib/customPresets";
import { TcgDb } from "@/lib/db";
import { getBuiltInPreset } from "@/presets";
import { decksForGame } from "./decks";
import {
  deleteDeck,
  deleteProfile,
  getDeck,
  listDecks,
  restoreDeck,
  saveDeck,
  saveProfile,
} from "./repo";

const commander = getBuiltInPreset("mtg.commander")!;
const constructed = getBuiltInPreset("mtg.constructed")!;

let db: TcgDb;
let owner: string;
beforeEach(async () => {
  db = new TcgDb(`decks-${Math.random()}`);
  owner = (await saveProfile({ name: "Dana", color: "#fff", contrast: false }, db, 1)).id;
});
afterEach(async () => {
  db.close();
  await db.delete();
});

const add = (name: string, presetId?: string, commanders: string[] = []) =>
  saveDeck({ profileId: owner, name, commanders, ...(presetId ? { presetId } : {}) }, db, 1);
const names = (list: { name: string }[]) => list.map((d) => d.name);

describe("decks for a game type", () => {
  it("fitting decks first, every other one under “Other decks”", async () => {
    await add("Atraxa", "mtg.commander", ["Atraxa"]);
    await add("Burn", "mtg.constructed");
    await add("Anything");
    await add("Lost", "custom.gone");
    const { fitting, other } = await decksForGame(owner, commander, db);
    expect(names(fitting)).toEqual(["Anything", "Atraxa"]);
    expect(names(other)).toEqual(["Burn", "Lost"]);
  });

  it("a copy with house rules uses the original's decks, and the other way round", async () => {
    const custom = await duplicateBuiltIn("mtg.commander", { db });
    await add("Atraxa", "mtg.commander", ["Atraxa"]);
    await add("House deck", custom.id, ["Krenko"]);
    await add("Burn", "mtg.constructed");
    expect(names((await decksForGame(owner, custom, db)).fitting)).toEqual([
      "Atraxa",
      "House deck",
    ]);
    expect(names((await decksForGame(owner, commander, db)).fitting)).toEqual([
      "Atraxa",
      "House deck",
    ]);
    expect(names((await decksForGame(owner, constructed, db)).fitting)).toEqual(["Burn"]);
    // Nothing disappears with the custom game type.
    await deleteCustomPreset(custom.id, db);
    expect(names((await decksForGame(owner, commander, db)).other)).toEqual(["Burn", "House deck"]);
  });
});

describe("undo a deleted deck", () => {
  it("brings back the same deck under the same id, newer than the delete", async () => {
    const deck = await saveDeck(
      {
        profileId: owner,
        name: "Atraxa",
        presetId: "mtg.commander",
        commanders: ["Atraxa"],
        art: { kind: "solid", value: "#123" },
        lastUsedAt: 5,
      },
      db,
      10,
    );
    await deleteDeck(deck.id, db);
    expect(await listDecks(owner, undefined, db)).toEqual([]);
    await restoreDeck(deck, db, 99);
    expect(await getDeck(deck.id, db)).toEqual({ ...deck, updatedAt: 99 });
  });

  it("doesn't bring back a deck without its player", async () => {
    const deck = await add("Atraxa");
    await deleteProfile(owner, db);
    await restoreDeck(deck, db);
    expect(await getDeck(deck.id, db)).toBeUndefined();
  });
});
