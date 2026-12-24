// Sync engine against the Firestore + Auth emulators (T4.3, T4.4).
// @req ARCH-007 @req SYNC-002 @req SYNC-003 @req PROF-003 @req SET-014 @req AUTH-003 @req SEC-001
// Saved setups ("Presets") have no PRD id; nearest: PROF-010.
import { afterEach, describe, expect, it } from "vitest";
import { doc, getDoc, getDocs, collection } from "firebase/firestore";
import * as fs from "firebase/firestore";
import { deleteProfile, saveDeck, saveProfile } from "@/lib/profiles/repo";
import { createSetup, deleteSetup, getSetup, renameSetup } from "@/lib/setups/repo";
import type { SetupDraft } from "@/lib/setups/types";
import { createGame, reduce, seededRng } from "@/engine";
import { setSetting } from "@/lib/db";
import { createRecord, enrichPartial, getRecord, saveRecord, updateRecord } from "@/lib/records";
import { getBuiltInPreset } from "@/presets";
import { snapshotLocal } from "@/lib/account/localData";
import { executeMerge, planMerge } from "@/lib/account/merge";
import { fetchRemoteItems, remoteAdapters } from "@/lib/sync/firestoreRemote";
import { RemoteChangedError } from "@/lib/sync/types";
import { device, PROJECT_ID, uniqueEmail, until, type Device } from "./clients";

const open: Device[] = [];
async function dev(email: string) {
  const d = await device(email);
  open.push(d);
  return d;
}
afterEach(async () => {
  for (const d of open.splice(0)) await d.close();
});

describe("sync across two devices of the same user (emulator)", () => {
  // @req ARCH-007 @req SYNC-002
  it("a profile created on A appears on B; edits and deletes propagate", async () => {
    const email = uniqueEmail("two");
    const a = await dev(email);
    const b = await dev(email);
    expect(a.uid).toBe(b.uid);
    await a.startSync();
    await b.startSync();

    const p = await saveProfile({ name: "Jean-Paul", color: "#34d399", contrast: false }, a.db);
    await saveDeck(
      {
        profileId: p.id,
        name: "Toxrill",
        presetId: "mtg.commander",
        commanders: ["Toxrill, the Corrosive"],
        colorIdentity: "UB",
      },
      a.db,
    );
    const onB = await until(
      () => b.db.profiles.get(p.id),
      (r) => r !== undefined,
    );
    expect(onB).toMatchObject({ name: "Jean-Paul", color: "#34d399", normalizedName: "jean-paul" });
    const deckB = await until(
      () => b.db.decks.where("profileId").equals(p.id).toArray(),
      (r) => r.length === 1,
    );
    expect(deckB[0]).toMatchObject({
      name: "Toxrill",
      colorIdentity: "UB",
      presetId: "mtg.commander",
    });

    // Edit on B wins (newer) and reaches A.
    await saveProfile(
      { ...onB!, id: p.id, name: "JP", color: "#ff0000", contrast: true } as never,
      b.db,
      Date.now() + 1000,
    );
    await until(
      () => a.db.profiles.get(p.id),
      (r) => r?.name === "JP",
    );

    // Delete on A → tombstone in the cloud → gone on B.
    await deleteProfile(p.id, a.db);
    await until(
      () => b.db.profiles.get(p.id),
      (r) => r === undefined,
    );
    await until(
      () => b.db.decks.count(),
      (n) => n === 0,
    );
    const remote = await getDoc(doc(a.firestore, `users/${a.uid}/profiles/${p.id}`));
    expect(remote.data()).toMatchObject({ deleted: true, name: "JP" });
  });

  // @req PROF-010
  it("profile and deck default backgrounds and Scryfall commanders sync to the other device", async () => {
    const email = uniqueEmail("bg");
    const a = await dev(email);
    const b = await dev(email);
    await a.startSync();
    await b.startSync();
    const art = {
      kind: "scryfall" as const,
      value: "https://cards.scryfall.io/art_crop/front/a/b/ab.jpg?1700000000",
      focal: { x: 0.5, y: 0.4, zoom: 1.25 },
      artist: "Victor Adame Minguez",
      cardName: "Atraxa, Praetors' Voice",
    };
    const p = await saveProfile(
      {
        name: "Bg",
        color: "#34d399",
        contrast: false,
        art: { kind: "gradient", value: "linear-gradient(red, blue)", origin: "profile" },
      },
      a.db,
    );
    const d = await saveDeck(
      {
        profileId: p.id,
        name: "Atraxa",
        presetId: "mtg.commander",
        commanders: ["Atraxa, Praetors' Voice", "Raised by Giants"],
        art: { ...art, origin: "commander" },
      },
      a.db,
    );
    const onB = await until(
      () => b.db.profiles.get(p.id),
      (r) => r !== undefined,
    );
    expect(onB!.art).toEqual({ kind: "gradient", value: "linear-gradient(red, blue)" });
    const deckB = await until(
      () => b.db.decks.get(d.id),
      (r) => r !== undefined,
    );
    expect(deckB!.art).toEqual(art);
    expect(deckB!.commanders).toEqual(["Atraxa, Praetors' Voice", "Raised by Giants"]);
    const remote = await getDoc(doc(a.firestore, `users/${a.uid}/profiles/${p.id}/decks/${d.id}`));
    expect(remote.data()?.art).not.toHaveProperty("origin");
  });

  // @req SET-014 @req PROF-003
  it("settings and the me profile sync; device-only settings stay local", async () => {
    const email = uniqueEmail("settings");
    const a = await dev(email);
    const b = await dev(email);
    await b.db.settings.put({ key: "app", value: { theme: "dark", haptics: true }, updatedAt: 1 });
    await a.startSync();
    await b.startSync();
    const me = await saveProfile({ name: "Me", color: "#fff", contrast: false, isMe: true }, a.db);
    await setSetting(
      "app",
      { theme: "light", haptics: false, keepAwake: false },
      a.db,
      Date.now() + 5000,
    );
    await setSetting("presetDefaults:mtg.commander", { players: 3 }, a.db, Date.now() + 5000);
    const app = await until(
      () => b.db.settings.get("app"),
      (r) => (r?.value as { theme?: string })?.theme === "light",
    );
    expect(app!.value).toEqual({ theme: "light", haptics: true });
    await until(
      () => b.db.settings.get("presetDefaults:mtg.commander"),
      (r) => r !== undefined,
    );
    await until(
      () => b.db.profiles.get(me.id),
      (r) => r?.isMe === true,
    );
    const userDoc = await getDoc(doc(a.firestore, `users/${a.uid}`));
    expect(userDoc.data()).toMatchObject({
      meProfileId: me.id,
      settings: { app: { theme: "light" } },
    });
    expect(JSON.stringify(userDoc.data())).not.toContain("haptics");
  });

  // @req SYNC-003
  it("game records sync when history sync is on", async () => {
    const email = uniqueEmail("records");
    const a = await dev(email);
    const b = await dev(email);
    await a.startSync({ historySync: true });
    await b.startSync({ historySync: false });
    await a.db.records.put({
      id: "g1",
      schemaVersion: 1,
      presetId: "mtg.commander",
      game: "Magic",
      startedAt: 1000,
      endedAt: 2000,
      durationMs: 1000,
      seats: [
        { name: "A", winner: true },
        { name: "B", winner: false },
      ],
    });
    await until(
      async () => (await getDoc(doc(a.firestore, `users/${a.uid}/games/g1`))).exists(),
      (x) => x,
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(await b.db.records.count()).toBe(0); // history sync off on B
  });

  // @req SYNC-003 @req HIST-035
  it("a corrected game reaches the other device: player, deck, commander, result", async () => {
    const email = uniqueEmail("correct");
    const a = await dev(email);
    const b = await dev(email);
    await a.startSync({ historySync: true });
    await b.startSync({ historySync: true });
    const rng = seededRng(1);
    let game = createGame(
      {
        preset: getBuiltInPreset("mtg.commander")!,
        players: 2,
        seats: [
          { name: "Dana", profileId: "p1", deckId: "d1", commanders: ["Krenko, Mob Boss"] },
          { name: "Josh" },
        ],
      },
      rng,
      Date.now() - 60_000,
    );
    const [first, second] = game.seats.map((s) => s.id) as [string, string];
    game = reduce(game, { type: "ELIMINATE", seatId: second, now: Date.now() }, { rng });
    await saveRecord(await createRecord(game, { now: Date.now() }), { db: a.db });

    const onB = () => getRecord(game.id, { db: b.db });
    const arrived = await until(onB, (r) => r !== undefined);
    await enrichPartial(arrived!, { db: b.db });
    expect((await onB())!.players[0]).toMatchObject({ identity: "p:p1", winner: true });

    await updateRecord(
      game.id,
      {
        names: { [first]: "Bob" },
        commanders: { [first]: ["Kaalia of the Vast"] },
        winners: [],
        outcome: "draw",
      },
      { db: a.db },
    );
    const corrected = await until(onB, (r) => r?.edited === true);
    expect(corrected!.outcome).toBe("draw");
    expect(corrected!.players[0]).toMatchObject({ name: "Bob", identity: "n:bob", winner: false });
    // The commander is in the snapshot, read when the history opens.
    const full = await enrichPartial(corrected!, { db: b.db });
    expect(full.players[0]!.commanders).toEqual(["Kaalia of the Vast"]);
    expect(full).toMatchObject({ outcome: "draw", edited: true });

    // And back: B corrects it again; what each device worked out for itself is no change.
    await updateRecord(game.id, { winners: [second] }, { db: b.db });
    await until(
      () => getRecord(game.id, { db: a.db }),
      (r) => r?.winners[0] === second,
    );
    expect((await getRecord(game.id, { db: a.db }))!.players[0]!.name).toBe("Bob");
  });
});

/** Write a document like a newer app version would (owner access skips the rules). */
async function patchAsOwner(path: string, field: string, value: string) {
  const res = await fetch(
    `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}` +
      `?updateMask.fieldPaths=${field}&updateMask.fieldPaths=updatedAt`,
    {
      method: "PATCH",
      headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: {
          [field]: { stringValue: value },
          updatedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    },
  );
  expect(res.ok).toBe(true);
}

describe("the cloud copy survives (emulator)", () => {
  const settle = () => new Promise((r) => setTimeout(r, 500));

  // @req SYNC-002 @req AUTH-004
  it("tables cleared on a device are downloaded again, not deleted from the account", async () => {
    const a = await dev(uniqueEmail("cleared"));
    await a.startSync();
    const names = ["Ann", "Ben", "Cid"];
    for (const name of names) await saveProfile({ name, color: "#fff", contrast: false }, a.db);
    const path = collection(a.firestore, `users/${a.uid}/profiles`);
    await until(
      async () => (await getDocs(path)).size,
      (n) => n === 3,
    );
    await a.engine!.whenIdle();
    await a.db.profiles.clear();
    await until(
      () => a.db.profiles.count(),
      (n) => n === 3,
    );
    expect((await getDocs(path)).docs.filter((d) => d.data().deleted)).toEqual([]);
  });

  // @req SYNC-002
  it("an edit made before another device's newer edit is not sent over it", async () => {
    const email = uniqueEmail("stale");
    const a = await dev(email);
    const b = await dev(email);
    await a.startSync();
    const p = await saveProfile({ name: "v1", color: "#fff", contrast: false }, a.db);
    const ref = doc(a.firestore, `users/${a.uid}/profiles/${p.id}`);
    await until(
      async () => (await getDoc(ref)).exists(),
      (x) => x,
    );
    await a.engine!.whenIdle();
    a.engine!.stop();
    // A edits while closed off from the cloud; B edits later and syncs first.
    await saveProfile({ ...p, name: "older edit" }, a.db);
    await settle();
    await b.startSync();
    await until(
      () => b.db.profiles.get(p.id),
      (r) => r !== undefined,
    );
    await saveProfile({ ...p, name: "newer edit" }, b.db);
    await until(
      async () => (await getDoc(ref)).data()?.name,
      (n) => n === "newer edit",
    );
    await a.startSync();
    await until(
      () => a.db.profiles.get(p.id),
      (r) => r?.name === "newer edit",
    );
    await settle();
    expect((await getDoc(ref)).data()?.name).toBe("newer edit");
  });

  // @req SYNC-002
  it("a document with a field of a newer version stays, here and in the cloud", async () => {
    const a = await dev(uniqueEmail("newer"));
    await a.startSync();
    const p = await saveProfile({ name: "Ann", color: "#fff", contrast: false }, a.db);
    const path = `users/${a.uid}/profiles/${p.id}`;
    await until(
      async () => (await getDoc(doc(a.firestore, path))).exists(),
      (x) => x,
    );
    await a.engine!.whenIdle();
    await patchAsOwner(path, "pronouns", "she/her");
    await settle();
    expect(await a.db.profiles.get(p.id)).toMatchObject({ name: "Ann" });
    await saveProfile({ ...p, name: "Anna" }, a.db);
    await settle();
    expect((await getDoc(doc(a.firestore, path))).data()).toMatchObject({
      name: "Ann",
      pronouns: "she/her",
    });
  });

  // @req SYNC-002
  it("a write based on an outdated version is refused with the version in the cloud", async () => {
    const a = await dev(uniqueEmail("outdated"));
    const profiles = remoteAdapters.profiles({ fs, db: a.firestore, uid: a.uid });
    const write = (name: string, seen: number) =>
      profiles.write(
        {
          id: "p1",
          updatedAt: 1,
          deleted: false,
          data: { name, normalizedName: name.toLowerCase(), color: "#fff", contrast: false },
        },
        seen,
      );
    await write("First", 0);
    const err = (await write("Second", 0).catch((e: unknown) => e)) as RemoteChangedError;
    expect(err).toBeInstanceOf(RemoteChangedError);
    expect(err.current).toMatchObject({ id: "p1", data: { name: "First" } });
    await write("Second", err.current!.updatedAt);
    const now = await getDoc(doc(a.firestore, `users/${a.uid}/profiles/p1`));
    expect(now.data()).toMatchObject({ name: "Second" });
  });

  // @req SET-014
  it("different settings changed on two devices are both kept", async () => {
    const email = uniqueEmail("settings-merge");
    const a = await dev(email);
    const b = await dev(email);
    const app = { theme: "dark", swipe: false, badges: "always" };
    await setSetting("app", app, a.db);
    await a.startSync();
    await b.startSync();
    await until(
      () => b.db.settings.get("app"),
      (r) => r !== undefined,
    );
    await Promise.all([a.engine!.whenIdle(), b.engine!.whenIdle()]);
    b.engine!.stop();
    await setSetting("app", { ...app, theme: "light" }, b.db);
    await settle();
    await setSetting("app", { ...app, swipe: true }, a.db);
    await until(
      async () => JSON.stringify((await getDoc(doc(a.firestore, `users/${a.uid}`))).data()),
      (s) => s.includes('"swipe":true'),
    );
    await b.startSync();
    const both = { theme: "light", swipe: true, badges: "always" };
    for (const d of [a, b])
      expect(
        (
          await until(
            () => d.db.settings.get("app"),
            (r) => JSON.stringify(Object.entries(r?.value ?? {}).sort()) === sorted(both),
          )
        )?.value,
      ).toEqual(both);
  });
});

const sorted = (o: object) => JSON.stringify(Object.entries(o).sort());

/** A 4-seat Commander pod, the saved-setup ("Preset") shape of src/lib/setups/types.ts. */
function podDraft(profileId?: string): SetupDraft {
  return {
    presetId: "mtg.commander",
    presetName: "MTG Commander",
    config: {
      startOverrides: { "mtg.life": 60 },
      thresholdOverrides: { "mtg.poison": 21 },
      timer: { mode: "bankDelay", bankMs: 1_200_000, delayMs: 5000, seatExtraMs: {} },
    },
    seats: ["Ann", "Ben", "Cid", "Dee"].map((name, i) => ({
      name,
      color: "#60a5fa",
      commanders: [],
      ...(i === 0 && profileId ? { profileId } : {}),
      ...(i === 2 ? { clockExtraMs: 120_000 } : {}),
    })),
    firstPlayerRule: "random",
    commanderArt: true,
  };
}

describe("saved setups (Presets) sync (emulator)", () => {
  // @req SYNC-002 @req PROF-010
  it("a preset saved on A appears on B; a rename and a delete propagate", async () => {
    const email = uniqueEmail("setups");
    const a = await dev(email);
    const b = await dev(email);
    await a.startSync();
    await b.startSync();
    const saved = await createSetup("Friday pod", podDraft(), { db: a.db });
    const onB = await until(
      () => getSetup(saved.id, b.db),
      (r) => r !== undefined,
    );
    expect(onB).toMatchObject({
      name: "Friday pod",
      presetId: "mtg.commander",
      config: saved.config,
      seats: saved.seats,
      order: 0,
      createdAt: saved.createdAt,
    });
    const remote = await getDoc(doc(a.firestore, `users/${a.uid}/setups/${saved.id}`));
    expect(remote.data()).toMatchObject({ name: "Friday pod", players: 4, schemaVersion: 1 });

    await renameSetup(saved.id, "Weekly pod", { db: b.db, now: Date.now() + 1000 });
    await until(
      () => getSetup(saved.id, a.db),
      (r) => r?.name === "Weekly pod",
    );
    await deleteSetup(saved.id, a.db);
    await until(
      () => b.db.setups.count(),
      (n) => n === 0,
    );
    const gone = await getDoc(doc(a.firestore, `users/${a.uid}/setups/${saved.id}`));
    expect(gone.data()).toMatchObject({ deleted: true });
  });

  // @req AUTH-003
  it("first sign-in merges a guest's presets with the cloud's, following merged profiles", async () => {
    const email = uniqueEmail("setups-merge");
    const cloud = await dev(email);
    await cloud.startSync();
    const ann = await saveProfile({ name: "Ann", color: "#111111", contrast: false }, cloud.db);
    const cloudSetup = await createSetup("Cloud pod", podDraft(ann.id), { db: cloud.db });
    await until(
      async () => (await getDocs(collection(cloud.firestore, `users/${cloud.uid}/setups`))).size,
      (n) => n === 1,
    );
    cloud.engine!.stop();

    const guest = await dev(email);
    const localAnn = await saveProfile(
      { name: "ann", color: "#222222", contrast: false },
      guest.db,
    );
    const local = await createSetup("Guest pod", podDraft(localAnn.id), { db: guest.db });
    const plan = planMerge(
      await snapshotLocal(guest.db),
      await fetchRemoteItems({ fs, db: guest.firestore, uid: guest.uid }),
    );
    expect(plan.needsChoice).toBe(true);
    await executeMerge(plan, "merge", { db: guest.db });
    await guest.startSync();
    await until(
      () => getSetup(cloudSetup.id, guest.db),
      (r) => r !== undefined,
    );
    // The guest's preset now points at the cloud profile id and was uploaded.
    expect((await getSetup(local.id, guest.db))?.seats[0]!.profileId).toBe(ann.id);
    const docs = await until(
      async () => (await getDocs(collection(guest.firestore, `users/${guest.uid}/setups`))).docs,
      (d) => d.length === 2,
    );
    expect(docs.map((d) => d.data().name).sort()).toEqual(["Cloud pod", "Guest pod"]);
  });
});

describe("isolation (emulator)", () => {
  // @req SEC-001
  it("another user never sees or reaches the first user's data", async () => {
    const a = await dev(uniqueEmail("iso-a"));
    const c = await dev(uniqueEmail("iso-c"));
    expect(a.uid).not.toBe(c.uid);
    await a.startSync();
    await c.startSync();
    const p = await saveProfile({ name: "Secret", color: "#000", contrast: false }, a.db);
    await until(
      async () => (await getDoc(doc(a.firestore, `users/${a.uid}/profiles/${p.id}`))).exists(),
      (x) => x,
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(await c.db.profiles.count()).toBe(0);
    await expect(getDocs(collection(c.firestore, `users/${a.uid}/profiles`))).rejects.toMatchObject(
      { code: "permission-denied" },
    );
  });
});

describe("guest → account merge (emulator)", () => {
  // @req AUTH-003
  it("merging local guest data into an account with cloud data loses nothing", async () => {
    const email = uniqueEmail("merge");
    // Device 1 already synced some cloud data.
    const cloud = await dev(email);
    await cloud.startSync();
    const alice = await saveProfile(
      { name: "Alice", color: "#111111", contrast: false },
      cloud.db,
      1000,
    );
    await cloud.db.presets.put({
      id: "custom-1",
      schemaVersion: 1,
      preset: { name: "Cloud preset", game: "Magic" },
      updatedAt: 1000,
    });
    await until(
      async () => (await getDocs(collection(cloud.firestore, `users/${cloud.uid}/presets`))).size,
      (n) => n === 1,
    );
    await until(
      async () => (await getDocs(collection(cloud.firestore, `users/${cloud.uid}/profiles`))).size,
      (n) => n === 1,
    );
    cloud.engine!.stop();

    // A guest device with overlapping (by name) and unique data signs in.
    const guest = await dev(email);
    const localAlice = await saveProfile(
      { name: "  alice ", color: "#222222", contrast: true },
      guest.db,
      Date.now() + 10_000,
    );
    await saveDeck({ profileId: localAlice.id, name: "Deck A", commanders: [] }, guest.db);
    const bob = await saveProfile({ name: "Bob", color: "#333333", contrast: false }, guest.db);
    const plan = planMerge(
      await snapshotLocal(guest.db),
      await fetchRemoteItems({ fs, db: guest.firestore, uid: guest.uid }),
    );
    expect(plan.needsChoice).toBe(true);
    expect(plan.profileRenames).toEqual([{ from: localAlice.id, to: alice.id }]);
    await executeMerge(plan, "merge", { db: guest.db });
    await guest.startSync();

    const profiles = await until(
      async () => (await getDocs(collection(guest.firestore, `users/${guest.uid}/profiles`))).docs,
      (d) => d.length === 2 && d.some((x) => x.data().color === "#222222"),
    );
    expect(profiles.map((d) => d.id).sort()).toEqual([alice.id, bob.id].sort());
    // Newer local edit of Alice won; the deck moved under the cloud profile id.
    expect(profiles.find((d) => d.id === alice.id)!.data()).toMatchObject({
      name: "alice",
      color: "#222222",
    });
    await until(
      async () =>
        (
          await getDocs(
            collection(guest.firestore, `users/${guest.uid}/profiles/${alice.id}/decks`),
          )
        ).size,
      (n) => n === 1,
    );
    // Cloud-only data arrived locally.
    await until(
      () => guest.db.presets.get("custom-1"),
      (r) => r !== undefined,
    );
    expect((await guest.db.profiles.toArray()).map((p) => p.id).sort()).toEqual(
      [alice.id, bob.id].sort(),
    );
    expect((await guest.db.decks.toArray())[0]).toMatchObject({
      profileId: alice.id,
      name: "Deck A",
    });
  });
});
