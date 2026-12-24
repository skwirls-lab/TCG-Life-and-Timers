// @req SYNC-002 @req PROF-003 @req SET-014
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TcgDb } from "@/lib/db";
import { deleteProfile } from "@/lib/profiles/repo";
import { dexieKv, localAdapters, settingsAdapter } from "./dexieLocal";

let db: TcgDb;
let n = 0;
beforeEach(async () => {
  db = new TcgDb(`sync-local-${++n}`);
  await db.open();
});
afterEach(async () => {
  db.close();
  await db.delete();
});

const row0 = {
  id: "p0",
  schemaVersion: 1,
  name: "p0",
  normalizedName: "p0",
  color: "#fff",
  contrast: false,
  updatedAt: 1,
};

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("Dexie local adapters", () => {
  it("lists syncable rows, applies upserts/deletes and reports changes", async () => {
    await db.profiles.put({
      id: "p1",
      schemaVersion: 1,
      name: "A",
      normalizedName: "a",
      color: "#fff",
      contrast: false,
      updatedAt: 1,
    });
    await db.profiles.put({
      id: "bad",
      schemaVersion: 1,
      name: "",
      normalizedName: "",
      color: "#fff",
      contrast: false,
      updatedAt: 1,
    });
    const logs: string[] = [];
    const a = localAdapters.profiles(db, (m) => logs.push(m));
    expect((await a.list()).map((i) => i.id)).toEqual(["p1"]);
    expect(logs).toHaveLength(1);

    let changes = 0;
    const unsub = a.subscribe(() => changes++);
    await until(() => changes > 0);
    const before = changes;
    await a.apply({
      id: "p2",
      updatedAt: 5,
      deleted: false,
      data: { name: "B", normalizedName: "b", color: "#000", contrast: true },
    });
    expect(await db.profiles.get("p2")).toMatchObject({
      name: "B",
      schemaVersion: 1,
      updatedAt: 5,
    });
    await until(() => changes > before);
    expect(changes).toBeGreaterThan(before);
    await a.apply({ id: "p1", updatedAt: 6, deleted: true, data: {} });
    expect(await db.profiles.get("p1")).toBeUndefined();
    unsub();
  });

  it("covers decks, presets, records and art tables", async () => {
    await localAdapters.decks(db).apply({
      id: "d1",
      parent: "p1",
      updatedAt: 1,
      deleted: false,
      data: { name: "D", presetId: "_none", commanders: [], colorIdentity: [] },
    });
    expect(await db.decks.get("d1")).toMatchObject({ profileId: "p1", name: "D" });
    await localAdapters.presets(db).apply({
      id: "c1",
      updatedAt: 1,
      deleted: false,
      data: { name: "P", game: "G", payload: '{"name":"P"}', schemaVersion: 1 },
    });
    expect((await db.presets.get("c1"))?.preset).toEqual({ name: "P" });
    expect(await localAdapters.records(db).list()).toEqual([]);
    expect(await localAdapters.art(db).list()).toEqual([]);
  });

  // @req SYNC-002
  it("knows which rows the user deleted, and forgets rows that came back", async () => {
    const row = (id: string) => ({ ...row0, id });
    await db.profiles.bulkPut(["p1", "p2", "p3"].map(row));
    const a = localAdapters.profiles(db);
    await deleteProfile("p1", db);
    await deleteProfile("p2", db);
    await db.profiles.delete("p3"); // not by the user
    expect([...(await a.deletions()).keys()].sort()).toEqual(["p1", "p2"]);
    expect((await localAdapters.decks(db).deletions()).size).toBe(0);
    await db.profiles.put(row("p2")); // Undo
    await a.forgetDeletions(["p1", "p2"]);
    expect([...(await a.deletions()).keys()]).toEqual(["p1"]);
  });

  it("applies many remote documents in one transaction, all or nothing", async () => {
    const a = localAdapters.profiles(db);
    const remote = (id: string, name: string, deleted = false) => ({
      id,
      updatedAt: 5,
      deleted,
      data: { name, normalizedName: name.toLowerCase(), color: "#000", contrast: true },
    });
    await a.applyAll!([remote("p1", "A"), remote("p2", "B")]);
    await a.applyAll!([remote("p1", "A", true), remote("p3", "C")]);
    expect((await a.get!(["p1", "p2", "p3"])).map((i) => i.id)).toEqual(["p2", "p3"]);
    await expect(
      a.applyAll!([remote("p4", "D"), { ...remote("p5", "E"), data: null as never }]),
    ).rejects.toThrow();
    expect(await db.profiles.get("p4")).toBeUndefined();
  });

  // @req PROF-003
  it("the me profile named by the settings waits for the profile to arrive", async () => {
    const settings = settingsAdapter(db);
    const remote = {
      id: "user",
      updatedAt: 9,
      deleted: false,
      data: { settings: { app: { theme: "light" } }, meProfileId: "p1" },
    };
    await settings.apply(remote);
    // The same content as the cloud, so nothing is pushed back.
    expect((await settings.list())[0]?.data).toEqual(remote.data);
    const profile = (id: string) => ({
      id,
      updatedAt: 5,
      deleted: false,
      data: { name: id, normalizedName: id, color: "#000", contrast: true },
    });
    await localAdapters.profiles(db).apply(profile("p0"));
    expect((await db.profiles.get("p0"))?.isMe).toBeUndefined();
    await localAdapters.profiles(db).apply(profile("p1"));
    expect((await db.profiles.get("p1"))?.isMe).toBe(true);
    expect((await settings.list())[0]?.data).toEqual(remote.data);

    // A choice made here meanwhile wins over the one that was waiting.
    await db.profiles.clear();
    await settings.apply(remote);
    await db.profiles.put({ ...row0, isMe: true });
    await localAdapters.profiles(db).apply(profile("p1"));
    expect((await db.profiles.get("p1"))?.isMe).toBeUndefined();
    expect((await settings.list())[0]?.data.meProfileId).toBe("p0");
  });

  it("settings adapter merges remote settings and the me profile", async () => {
    await db.settings.put({ key: "app", value: { theme: "dark", haptics: false }, updatedAt: 3 });
    await db.settings.put({ key: "presetDefaults:old", value: { players: 3 }, updatedAt: 4 });
    await db.profiles.put({
      id: "p1",
      schemaVersion: 1,
      name: "A",
      normalizedName: "a",
      color: "#fff",
      contrast: false,
      updatedAt: 1,
      isMe: true,
    });
    await db.profiles.put({
      id: "p2",
      schemaVersion: 1,
      name: "B",
      normalizedName: "",
      color: "#fff",
      contrast: false,
      updatedAt: 1,
    });
    let applied = 0;
    const s = settingsAdapter(db, { onApplied: () => applied++ });
    expect(await s.list()).toEqual([
      {
        id: "user",
        updatedAt: 4,
        deleted: false,
        data: {
          settings: { app: { theme: "dark" }, "presetDefaults:old": { players: 3 } },
          meProfileId: "p1",
        },
      },
    ]);
    await s.apply({
      id: "user",
      updatedAt: 9,
      deleted: false,
      data: {
        settings: { app: { theme: "light" }, "presetDefaults:new": { players: 2 } },
        meProfileId: "p2",
      },
    });
    expect((await db.settings.get("app"))?.value).toEqual({ theme: "light", haptics: false });
    expect(await db.settings.get("presetDefaults:old")).toBeUndefined();
    expect((await db.settings.get("presetDefaults:new"))?.value).toEqual({ players: 2 });
    expect((await db.profiles.get("p1"))?.isMe).toBeUndefined();
    expect(await db.profiles.get("p2")).toMatchObject({ isMe: true, normalizedName: "b" });
    expect(applied).toBe(1);
    await s.apply({ id: "user", updatedAt: 10, deleted: true, data: {} });
    expect(applied).toBe(1);
    let changes = 0;
    const unsub = s.subscribe(() => changes++);
    await until(() => changes > 0);
    unsub();
  });

  it("kv store reads, writes and deletes", async () => {
    const kv = dexieKv(db);
    expect(await kv.get("x")).toBeUndefined();
    await kv.set("x", { a: 1 });
    expect(await kv.get("x")).toEqual({ a: 1 });
    await kv.delete("x");
    expect(await kv.get("x")).toBeUndefined();
    await kv.batch([
      ["a:1", 1],
      ["a:2", 2],
      ["b:1", 3],
    ]);
    await kv.batch([
      ["a:1", undefined],
      ["a:3", { ok: true }],
    ]);
    expect(await kv.entries("a:")).toEqual([
      ["a:2", 2],
      ["a:3", { ok: true }],
    ]);
  });
});
