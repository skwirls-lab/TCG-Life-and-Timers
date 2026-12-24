/**
 * Firestore remote adapters (T4.3). The `firebase/firestore` module is injected (it is loaded
 * with a dynamic import by ./cloudSync.ts, PERF-003), which also makes these unit-testable.
 *
 * Every write is `{ ...XDataSchema.parse(data), updatedAt: serverTimestamp() }` (D-013): rules
 * require `updatedAt == request.time`. Snapshots are validated with the `*DocSchema` variants;
 * documents that can't be read (a newer app version's fields, or a write the server hasn't
 * confirmed) are reported as `unreadable`: they exist, so nothing may treat them as deleted.
 *
 * Writes run in a transaction that first checks the cloud version they are based on. That also
 * keeps them out of the SDK's own offline queue, which would send them days later without looking
 * at what other devices saved in the meantime.
 */
import type * as FirestoreModule from "firebase/firestore";
import type { Firestore } from "firebase/firestore";
import type { ZodType } from "zod";
import {
  artDataSchema,
  artDocSchema,
  deckDataSchema,
  deckDocSchema,
  gameDataSchema,
  gameDocSchema,
  paths,
  presetDataSchema,
  presetDocSchema,
  setupDataSchema,
  setupDocSchema,
  profileDataSchema,
  profileDocSchema,
  userDataSchema,
  timestampSchema,
  userDocSchema,
  type TimestampLike,
} from "@/lib/firebase/docs";
import { toJsonObject } from "./json";
import { SETTINGS_ITEM_ID } from "./mappers";
import {
  RemoteChangedError,
  type RemoteAdapter,
  type RemoteSnapshot,
  type SyncItem,
  type Unsubscribe,
} from "./types";

export type FirestoreApi = Pick<
  typeof FirestoreModule,
  "collection" | "doc" | "onSnapshot" | "runTransaction" | "getDoc" | "getDocs" | "serverTimestamp"
>;

type Log = (msg: string, detail?: unknown) => void;

export interface RemoteContext {
  fs: FirestoreApi;
  db: Firestore;
  uid: string;
  log?: Log;
}

export function timestampMs(ts: TimestampLike): number {
  return ts.seconds * 1000 + Math.floor(ts.nanoseconds / 1e6);
}

interface DocLike {
  id: string;
  data(): Record<string, unknown>;
  metadata: { hasPendingWrites: boolean };
}

/** Parse one Firestore document into a SyncItem (null when invalid). */
export function docToItem(
  d: { id: string; data(): unknown },
  schema: ZodType,
  log: Log,
  parent?: string,
): SyncItem | null {
  const r = schema.safeParse(d.data());
  if (!r.success) {
    log(`sync: skipping invalid remote doc ${d.id}`, r.error.issues[0]);
    return null;
  }
  const { updatedAt, deleted, ...rest } = r.data as {
    updatedAt: TimestampLike;
    deleted?: boolean;
  } & Record<string, unknown>;
  return {
    id: d.id,
    parent,
    updatedAt: timestampMs(updatedAt),
    deleted: deleted === true,
    data: toJsonObject(rest),
  };
}

interface ParsedDocs {
  items: SyncItem[];
  unreadable: string[];
}

/**
 * Parses the documents of a snapshot. `lastServer` keeps the last server-confirmed version of
 * each doc, so that a doc with a pending local write (whose `updatedAt` is not known yet) still
 * appears as it was; without such a version it is unreadable until the server confirms it.
 */
function parseDocs(
  docs: DocLike[],
  lastServer: Map<string, SyncItem>,
  schema: ZodType,
  log: Log,
  parent?: string,
): ParsedDocs {
  const items: SyncItem[] = [];
  const unreadable: string[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    seen.add(d.id);
    const known = lastServer.get(d.id);
    const data = d.metadata.hasPendingWrites ? undefined : d.data();
    // Every snapshot lists every document: only parse the ones that changed.
    const same = !data || (known && updatedMs(data) === known.updatedAt);
    const item = same ? known : docToItem({ id: d.id, data: () => data }, schema, log, parent);
    if (item) {
      lastServer.set(d.id, item);
      items.push(item);
    } else unreadable.push(d.id);
  }
  for (const id of [...lastServer.keys()]) if (!seen.has(id)) lastServer.delete(id);
  return { items, unreadable };
}

/** Server time of a stored document (0 when it has none we understand). */
function updatedMs(data: Record<string, unknown> | undefined): number {
  const ts = timestampSchema.safeParse(data?.updatedAt);
  return ts.success ? timestampMs(ts.data) : 0;
}

/**
 * Write one document unless the cloud has a version newer than `seen` (see RemoteAdapter.write).
 * `build` gets the current document (undefined when there is none).
 */
async function writeUnlessNewer(
  ctx: RemoteContext,
  path: string,
  seen: number,
  parse: (d: { id: string; data(): unknown }) => SyncItem | null,
  build: (current: Record<string, unknown> | undefined) => Record<string, unknown>,
): Promise<void> {
  const { fs, db } = ctx;
  await fs.runTransaction(db, async (tx) => {
    const ref = fs.doc(db, path);
    const cur = await tx.get(ref);
    const data = cur.exists() ? cur.data() : undefined;
    if (data && updatedMs(data) > seen)
      throw new RemoteChangedError(parse({ id: cur.id, data: () => data }));
    tx.set(ref, build(data));
  });
}

function payload(schema: ZodType, item: SyncItem, fs: FirestoreApi): Record<string, unknown> {
  const parsed = schema.parse(item.deleted ? { ...item.data, deleted: true } : item.data);
  return { ...toJsonObject(parsed as object), updatedAt: fs.serverTimestamp() };
}

/** A flat collection under users/{uid} (profiles, presets, setups, games, art). */
export function collectionRemote(
  ctx: RemoteContext,
  collectionPath: string,
  dataSchema: ZodType,
  docSchema: ZodType,
): RemoteAdapter {
  const { fs, db } = ctx;
  const log = ctx.log ?? (() => {});
  return {
    subscribe(onSnap, onError) {
      const lastServer = new Map<string, SyncItem>();
      return fs.onSnapshot(
        fs.collection(db, collectionPath),
        { includeMetadataChanges: true },
        (snap) =>
          onSnap({
            ...parseDocs(snap.docs, lastServer, docSchema, log),
            fromServer: !snap.metadata.fromCache,
          }),
        onError,
      );
    },
    async write(item, seen) {
      const next = payload(dataSchema, item, fs);
      await writeUnlessNewer(
        ctx,
        `${collectionPath}/${item.id}`,
        seen,
        (d) => docToItem(d, docSchema, log),
        () => next,
      );
    },
  };
}

/** Decks live under their profile: one listener per profile document. */
export function decksRemote(ctx: RemoteContext): RemoteAdapter {
  const { fs, db, uid } = ctx;
  const log = ctx.log ?? (() => {});
  return {
    subscribe(onSnap, onError) {
      const perProfile = new Map<
        string,
        ParsedDocs & { unsub: Unsubscribe; fromServer: boolean }
      >();
      let profilesFromServer = false;
      let closed = false;
      const emit = () => {
        const snap: RemoteSnapshot = {
          items: [...perProfile.values()].flatMap((p) => p.items),
          unreadable: [...perProfile.values()].flatMap((p) => p.unreadable),
          fromServer: profilesFromServer && [...perProfile.values()].every((p) => p.fromServer),
        };
        onSnap(snap);
      };
      const unsubProfiles = fs.onSnapshot(
        fs.collection(db, paths.profiles(uid)),
        { includeMetadataChanges: true },
        (snap) => {
          profilesFromServer = !snap.metadata.fromCache;
          const ids = new Set(snap.docs.map((d) => d.id));
          for (const [id, entry] of perProfile)
            if (!ids.has(id)) {
              entry.unsub();
              perProfile.delete(id);
            }
          for (const id of ids) {
            if (perProfile.has(id)) continue;
            const lastServer = new Map<string, SyncItem>();
            const entry = {
              unsub: () => {},
              items: [] as SyncItem[],
              unreadable: [] as string[],
              fromServer: false,
            };
            perProfile.set(id, entry);
            entry.unsub = fs.onSnapshot(
              fs.collection(db, paths.decks(uid, id)),
              { includeMetadataChanges: true },
              (ds) => {
                Object.assign(entry, parseDocs(ds.docs, lastServer, deckDocSchema, log, id));
                entry.fromServer = !ds.metadata.fromCache;
                if (!closed) emit();
              },
              onError,
            );
          }
          emit();
        },
        onError,
      );
      return () => {
        closed = true;
        unsubProfiles();
        for (const e of perProfile.values()) e.unsub();
        perProfile.clear();
      };
    },
    async write(item, seen) {
      const parent = item.parent;
      if (!parent) throw Object.assign(new Error("deck without profile"), { code: "invalid" });
      const next = payload(deckDataSchema, item, fs);
      await writeUnlessNewer(
        ctx,
        paths.deck(uid, parent, item.id),
        seen,
        (d) => docToItem(d, deckDocSchema, log, parent),
        () => next,
      );
    },
  };
}

/** The settings item of a user document (null when it can't be read). */
function userDocToItem(d: { data(): unknown }, log: Log): SyncItem | null {
  const r = userDocSchema.safeParse(d.data());
  if (!r.success) {
    log("sync: skipping invalid user doc", r.error.issues[0]);
    return null;
  }
  return {
    id: SETTINGS_ITEM_ID,
    updatedAt: timestampMs(r.data.updatedAt),
    deleted: false,
    data: toJsonObject({ settings: r.data.settings ?? {}, meProfileId: r.data.meProfileId }),
  };
}

/** Settings + "me" profile live in users/{uid} (createdAt is immutable, D-013). */
export function userDocRemote(ctx: RemoteContext, displayName: () => string): RemoteAdapter {
  const { fs, db, uid } = ctx;
  const log = ctx.log ?? (() => {});
  return {
    subscribe(onSnap, onError) {
      let last: SyncItem | null = null;
      return fs.onSnapshot(
        fs.doc(db, paths.user(uid)),
        { includeMetadataChanges: true },
        (snap) => {
          const fromServer = !snap.metadata.fromCache;
          if (!snap.exists()) last = null;
          else if (!snap.metadata.hasPendingWrites) last = userDocToItem(snap, log);
          onSnap({
            items: last ? [last] : [],
            unreadable: snap.exists() && !last ? [SETTINGS_ITEM_ID] : [],
            fromServer,
          });
        },
        onError,
      );
    },
    async write(item, seen) {
      const data = userDataSchema.parse({
        displayName: displayName().slice(0, 100),
        settings: item.data.settings ?? {},
        meProfileId: item.data.meProfileId,
      });
      await writeUnlessNewer(
        ctx,
        paths.user(uid),
        seen,
        (d) => userDocToItem(d, log),
        (current) => ({
          ...toJsonObject(data),
          createdAt: current?.createdAt ?? fs.serverTimestamp(),
          updatedAt: fs.serverTimestamp(),
        }),
      );
    },
  };
}

export const remoteAdapters = {
  profiles: (ctx: RemoteContext) =>
    collectionRemote(ctx, paths.profiles(ctx.uid), profileDataSchema, profileDocSchema),
  presets: (ctx: RemoteContext) =>
    collectionRemote(ctx, paths.presets(ctx.uid), presetDataSchema, presetDocSchema),
  setups: (ctx: RemoteContext) =>
    collectionRemote(ctx, paths.setups(ctx.uid), setupDataSchema, setupDocSchema),
  records: (ctx: RemoteContext) =>
    collectionRemote(ctx, paths.games(ctx.uid), gameDataSchema, gameDocSchema),
  art: (ctx: RemoteContext) =>
    collectionRemote(ctx, paths.arts(ctx.uid), artDataSchema, artDocSchema),
  decks: decksRemote,
  settings: userDocRemote,
};

/** One-shot read of everything the user has in the cloud (guest → account merge planning). */
export type RemoteData = Record<
  "profiles" | "decks" | "presets" | "setups" | "records" | "art" | "settings",
  SyncItem[]
>;

export async function fetchRemoteItems(ctx: RemoteContext): Promise<RemoteData> {
  const { fs, db, uid } = ctx;
  const log = ctx.log ?? (() => {});
  const read = async (path: string, schema: ZodType, parent?: string) => {
    const snap = await fs.getDocs(fs.collection(db, path));
    return snap.docs
      .map((d) => docToItem(d, schema, log, parent))
      .filter((i): i is SyncItem => i !== null);
  };
  const profiles = await read(paths.profiles(uid), profileDocSchema);
  const decks = (
    await Promise.all(profiles.map((p) => read(paths.decks(uid, p.id), deckDocSchema, p.id)))
  ).flat();
  const user = await fs.getDoc(fs.doc(db, paths.user(uid)));
  const settings = user.exists() ? userDocToItem(user, log) : null;
  return {
    profiles,
    decks,
    presets: await read(paths.presets(uid), presetDocSchema),
    setups: await read(paths.setups(uid), setupDocSchema),
    records: await read(paths.games(uid), gameDocSchema),
    art: await read(paths.arts(uid), artDocSchema),
    settings: settings ? [settings] : [],
  };
}
