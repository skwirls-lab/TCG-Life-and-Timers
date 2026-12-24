// @req AUTH-004 @req AUTH-003
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TcgDb } from "@/lib/db";
import { kvKeys } from "@/lib/sync/engine";
import { countRows, findLocalOnly } from "./localOnly";

let db: TcgDb;
let n = 0;
beforeEach(async () => {
  db = new TcgDb(`local-only-${++n}`);
  await db.open();
});
afterEach(async () => {
  db.close();
  await db.delete();
});

const data = { name: "Ann", normalizedName: "ann", color: "#fff", contrast: false };
const gameData = {
  schemaVersion: 1,
  presetId: "x",
  game: "G",
  startedAt: 1,
  endedAt: 2,
  durationMs: 1,
  seats: [{ name: "A", winner: true }],
};
const shadow = async (c: string, id: string, d: object, deleted = false) => {
  const value = { data: d, deleted, local: 1, remote: 1 };
  await db.kv.put({ key: kvKeys.doc("u1", c, id), value });
};

describe("findLocalOnly", () => {
  it("lists rows without the same content in the account", async () => {
    const row = (id: string, name = "Ann") => ({
      ...data,
      id,
      schemaVersion: 1,
      name,
      normalizedName: name.toLowerCase(),
      updatedAt: 1,
    });
    await db.profiles.bulkPut([row("same"), row("edited", "Anna"), row("new"), row("deleted")]);
    await db.profiles.put(row("invalid", ""));
    for (const id of ["same", "edited"]) await shadow("profiles", id, data);
    await shadow("profiles", "deleted", data, true);
    const rows = await findLocalOnly(db, "u1");
    expect(rows).toEqual({ profiles: ["deleted", "edited", "invalid", "new"] });
    expect(countRows(rows)).toBe(4);
    expect(countRows(await findLocalOnly(db, null))).toBe(5);
    expect(countRows(await findLocalOnly(db, "someone else"))).toBe(5);
  });

  it("a compacted game is saved; a game edited here is not", async () => {
    await db.records.bulkPut([
      { ...gameData, id: "compacted" },
      { ...gameData, id: "edited", seats: [{ name: "A", winner: false }] },
    ]);
    for (const id of ["compacted", "edited"])
      await shadow("records", id, { ...gameData, log: "full replay" });
    expect(await findLocalOnly(db, "u1")).toEqual({ records: ["edited"] });
  });

  it("images count until they are uploaded; copies of card art never do", async () => {
    await db.art.bulkPut([
      { id: "mine", blob: new Blob([]), meta: { source: "upload" } },
      { id: "sf_1", blob: new Blob([]), meta: { source: "scryfall" } },
    ]);
    expect(await findLocalOnly(db, "u1")).toEqual({ art: ["mine"] });
  });
});
