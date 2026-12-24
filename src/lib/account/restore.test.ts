import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGame, seededRng } from "@/engine";
import { TcgDb } from "@/lib/db";
import {
  deleteDeck,
  deleteProfile,
  listProfiles,
  saveDeck,
  saveProfile,
} from "@/lib/profiles/repo";
import {
  type GameRecord,
  buildRecord,
  deleteRecord,
  listRecords,
  saveRecord,
  updateRecord,
} from "@/lib/records";
import { toCustom } from "@/lib/customPresets";
import { createSetup, listSetups } from "@/lib/setups/repo";
import { dexieKv } from "@/lib/sync/dexieLocal";
import { kvKeys } from "@/lib/sync/engine";
import { getBuiltInPreset } from "@/presets";
import { defaultAppSettings } from "@/state/settingsStore";
import { buildExport } from "./export";
import { parseBackup, planRestore, restoreBackup, type Backup } from "./restore";

const T = 1_780_000_000_000;
const commander = getBuiltInPreset("mtg.commander")!;
let n = 0;
let a: TcgDb;
let b: TcgDb;

beforeEach(() => {
  a = new TcgDb(`restore-a-${++n}`);
  b = new TcgDb(`restore-b-${n}`);
});
afterEach(async () => {
  for (const db of [a, b]) {
    db.close();
    await db.delete();
  }
});

function record(id: string, seats: { name: string; profileId?: string; deckId?: string }[]) {
  const game = createGame(
    { preset: commander, players: seats.length, seats },
    seededRng(1),
    T - 60_000,
  );
  const decision = { kind: "winners" as const, seatIds: [game.seats[0]!.id] };
  return { ...buildRecord(game, { now: T, decision }), id };
}

/** Dana and her deck, a saved setup, a custom game type, a game and some settings. */
async function fill(db: TcgDb) {
  const dana = await saveProfile({ name: "Dana", color: "#112233", contrast: false }, db, T);
  const deck = await saveDeck(
    { profileId: dana.id, name: "Goblins", presetId: commander.id, commanders: ["Krenko"] },
    db,
    T,
  );
  await db.presets.put({
    id: "custom.house",
    schemaVersion: 1,
    preset: toCustom({ ...commander, name: "House" }, "custom.house"),
    updatedAt: T,
  });
  const seat = { color: "#112233", commanders: [] };
  await createSetup(
    "Friday",
    {
      presetId: commander.id,
      presetName: "Commander",
      config: {},
      seats: [
        { ...seat, name: "Dana", profileId: dana.id, deckId: deck.id },
        { ...seat, name: "Josh" },
      ],
      firstPlayerRule: "random",
    },
    { db, now: T },
  );
  await saveRecord(
    record("g1", [{ name: "Dana", profileId: dana.id, deckId: deck.id }, { name: "Josh" }]),
    { db },
  );
  await db.settings.put({
    key: "app",
    value: { ...defaultAppSettings(), theme: "light" },
    updatedAt: T,
  });
  await db.settings.put({
    key: "presetDefaults:mtg.commander",
    value: { players: 3 },
    updatedAt: T,
  });
  return { dana, deck };
}

async function fileOf(db: TcgDb): Promise<Backup> {
  const parsed = parseBackup(JSON.stringify(await buildExport(db, T)));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.backup;
}

const all = async (db: TcgDb) => ({
  profiles: await db.profiles.toArray(),
  decks: await db.decks.toArray(),
  presets: await db.presets.toArray(),
  setups: await db.setups.toArray(),
  records: await db.records.toArray(),
  settings: await db.settings.toArray(),
});

describe("restore from a backup", () => {
  it("brings everything back on an empty device; a second time changes nothing", async () => {
    await fill(a);
    const file = await fileOf(a);
    expect(file.exportedAt).toBe(T);
    expect(file.invalid).toBe(0);
    const plan = await restoreBackup(file, { db: b, now: T + 5 });
    expect(plan.counts.profiles).toEqual({ total: 1, added: 1, updated: 0 });
    expect(plan.settings).toBe(true);
    expect(await all(b)).toEqual(await all(a));
    const again = await planRestore(file, { db: b });
    expect(again.changes).toBe(false);
    expect(again.counts.records).toEqual({ total: 1, added: 0, updated: 0 });
  });

  it("keeps what is newer here and takes what is newer in the file", async () => {
    const { dana, deck } = await fill(a);
    const file = await fileOf(a);
    await saveProfile({ ...dana, name: "Dana K" }, a, T + 100);
    await a.decks.update(deck.id, { name: "Old goblins", updatedAt: T - 100 });
    await restoreBackup(file, { db: a });
    expect((await a.profiles.get(dana.id))?.name).toBe("Dana K");
    expect((await a.decks.get(deck.id))?.name).toBe("Goblins");
  });

  it("a profile with the same name is the same person: nothing is doubled, links follow", async () => {
    await fill(a);
    const here = await saveProfile({ name: " dana ", color: "#445566", contrast: true }, b, T + 50);
    await restoreBackup(await fileOf(a), { db: b });
    expect(await listProfiles(b)).toHaveLength(1);
    expect((await listProfiles(b))[0]).toMatchObject({ id: here.id, color: "#445566" });
    const [deck] = await b.decks.toArray();
    expect(deck).toMatchObject({ profileId: here.id, name: "Goblins" });
    expect((await listSetups(b))[0]!.seats[0]).toMatchObject({ profileId: here.id });
    const [game] = await listRecords({ db: b });
    expect(game!.players[0]).toMatchObject({ profileId: here.id, identity: `p:${here.id}` });
    expect(game!.seats[0]).toMatchObject({ profileId: here.id, deckId: deck!.id });
    // The same deck made by hand on this device isn't doubled either.
    await b.decks.clear();
    const own = await saveDeck(
      { profileId: here.id, name: "goblins", commanders: ["krenko"] },
      b,
      T + 60,
    );
    await b.records.clear();
    await restoreBackup(await fileOf(a), { db: b });
    expect(await b.decks.count()).toBe(1);
    expect((await listRecords({ db: b }))[0]!.players[0]!.deckId).toBe(own.id);
  });

  it("brings back what was deleted, as a change made now", async () => {
    const { dana, deck } = await fill(a);
    const file = await fileOf(a);
    await deleteDeck(deck.id, a);
    await deleteProfile(dana.id, a);
    await deleteRecord("g1", { db: a });
    await restoreBackup(file, { db: a, now: T + 999 });
    expect((await a.profiles.get(dana.id))?.updatedAt).toBe(T + 999);
    expect((await a.decks.get(deck.id))?.updatedAt).toBe(T + 999);
    const marks = (await a.kv.toArray()).map((r) => r.key).filter((k) => k.includes(dana.id));
    expect(marks).toEqual([]);
    // A game deleted from an account can't return under its own id, and isn't added twice.
    const ids = (await listRecords({ db: a })).map((r) => r.id);
    expect(ids).toEqual(["g1-2"]);
    expect((await planRestore(file, { db: a })).changes).toBe(false);
  });

  it("knows what the account has deleted", async () => {
    const { dana } = await fill(a);
    const file = await fileOf(a);
    await dexieKv(b).set(kvKeys.doc("u1", "profiles", dana.id), {
      data: {},
      deleted: true,
      local: 1,
      remote: 2,
    });
    const forAccount = await planRestore(file, { db: b, uid: "u1", now: T + 7 });
    expect(forAccount.put.profiles[0]!.updatedAt).toBe(T + 7);
    const forGuest = await planRestore(file, { db: b, now: T + 7 });
    expect(forGuest.put.profiles[0]!.updatedAt).toBe(T);
  });

  it("a corrected game only gives way to a later correction", async () => {
    await fill(a);
    await updateRecord("g1", { names: { s2: "Kim" } }, { db: a, now: T + 10 });
    const file = await fileOf(a);
    await saveRecord(
      { ...record("g1", [{ name: "Dana" }, { name: "Josh" }]), updatedAt: T },
      { db: b },
    );
    expect((await planRestore(file, { db: b })).counts.records.updated).toBe(1);
    await updateRecord("g1", { names: { s2: "Robin" } }, { db: b, now: T + 20 });
    expect((await planRestore(file, { db: b })).counts.records.updated).toBe(0);
  });

  it("fills in a synced game without details, but never takes back a correction", async () => {
    await fill(a);
    const file = await fileOf(a);
    const full = (await a.records.get("g1")) as unknown as GameRecord;
    const { id, schemaVersion, presetId, game, startedAt, endedAt, durationMs, seats } = full;
    const synced = { id, schemaVersion, presetId, game, startedAt, endedAt, durationMs };
    await b.records.put({ ...synced, seats, partial: true });
    expect((await planRestore(file, { db: b })).counts.records.updated).toBe(1);
    const corrected = seats.map((s) => ({ ...s, winner: !s.winner }));
    await b.records.put({ ...synced, seats: corrected, partial: true });
    expect((await planRestore(file, { db: b })).counts.records.updated).toBe(0);
  });

  it("settings: only over defaults or older ones", async () => {
    await fill(a);
    const file = await fileOf(a);
    await b.settings.put({ key: "app", value: defaultAppSettings(), updatedAt: T + 100 });
    await restoreBackup(file, { db: b });
    expect((await b.settings.get("app"))?.value).toMatchObject({ theme: "light" });
    const own = { ...defaultAppSettings(), theme: "highContrast" };
    await b.settings.put({ key: "app", value: own, updatedAt: T + 100 });
    await restoreBackup(file, { db: b });
    expect((await b.settings.get("app"))?.value).toMatchObject({ theme: "highContrast" });
  });

  it("restores more than the free plan holds", async () => {
    for (const name of ["A", "B", "C", "D", "E", "F"])
      await saveProfile({ name, color: "#112233", contrast: false }, a, T);
    await restoreBackup(await fileOf(a), { db: b });
    expect(await b.profiles.count()).toBe(6);
  });

  it("one 'this is me' stays one", async () => {
    await saveProfile({ name: "Ann", color: "#112233", contrast: false, isMe: true }, a, T);
    const bo = await saveProfile(
      { name: "Bo", color: "#112233", contrast: false, isMe: true },
      b,
      T,
    );
    await restoreBackup(await fileOf(a), { db: b });
    const me = (await listProfiles(b)).filter((p) => p.isMe);
    expect(me.map((p) => p.id)).toEqual([bo.id]);
  });
});

describe("parseBackup", () => {
  const file = (over: object) =>
    JSON.stringify({ format: "tcg-life-export", version: 1, exportedAt: "x", ...over });

  it("says why a file can't be used", () => {
    expect(parseBackup("not json")).toEqual({ ok: false, error: "json" });
    expect(parseBackup("[]")).toEqual({ ok: false, error: "format" });
    expect(parseBackup('{"format":"other"}')).toEqual({ ok: false, error: "format" });
    expect(parseBackup(file({ version: 2 }))).toEqual({ ok: false, error: "version" });
    expect(parseBackup(file({ profiles: [] }))).toEqual({ ok: false, error: "empty" });
  });

  it("leaves out what doesn't fit and unknown fields", () => {
    const parsed = parseBackup(
      file({
        profiles: [
          { id: "p1", name: " Dana ", color: "url(https://x)", evil: 1, updatedAt: 5 },
          { id: "p1", name: "Twice" },
          { id: "../x", name: "Path" },
          { id: "p2", name: "  " },
          null,
        ],
        presets: [{ id: "mtg.commander", preset: commander }],
        setups: ["x"],
        records: [{ id: "r1" }],
        settings: [
          { key: "app", value: { theme: "light", junk: 1 }, updatedAt: 1 },
          { key: "sync:secret", value: 1 },
        ],
        art: [
          { id: "u1", meta: {} },
          { id: "sf_1", meta: { source: "scryfall" } },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const { backup } = parsed;
    expect(backup.exportedAt).toBeNull();
    expect(backup.profiles).toEqual([
      {
        id: "p1",
        name: "Dana",
        normalizedName: "dana",
        color: "#60a5fa",
        contrast: false,
        updatedAt: 5,
        schemaVersion: 1,
      },
    ]);
    expect(backup.invalid).toBe(7);
    expect(backup.images).toBe(1);
    expect(backup.settings).toEqual([
      { key: "app", value: { ...defaultAppSettings(), theme: "light" }, updatedAt: 1 },
    ]);
  });

  it("reads a games-only export too", async () => {
    await fill(a);
    const { records } = await buildExport(a);
    const parsed = parseBackup(
      JSON.stringify({ format: "tcg-life-records", version: 1, exportedAt: "", records }),
    );
    expect(parsed.ok && parsed.backup.records.map((r) => r.id)).toEqual(["g1"]);
  });
});
