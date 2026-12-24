/**
 * Guest → account merge (T4.4, AUTH-003). On the first sign-in on a device, local data is merged
 * into the account. When both sides have data the user picks:
 * - "merge" (default): match by id, then profiles by normalized name; the newer `updatedAt`
 *   wins per document. Nothing is dropped: unmatched documents from both sides are kept.
 * - "cloudOnly": the device's synced tables are replaced by the cloud copy (the caller asks
 *   again first when that deletes something the account doesn't have, `plan.unsaved`).
 *
 * When the data on the device was last used with a different account (a shared phone), the user is
 * always asked, and nothing is uploaded or removed before they answer. There "cloudOnly" clears
 * the device completely, history included.
 *
 * `planMerge` is pure. `executeMerge` only rewrites local ids (name matches) or clears local
 * tables; the sync engine then performs the per-id last-write-wins reconciliation.
 *
 * A name-matched profile id is rewritten everywhere it is referenced on the device, in the same
 * transaction (B-7): decks, game records (players[].profileId + identity `p:<id>`, seats[]) and
 * stored active games (seats[].profileId) and saved setups (seats[].profileId). The in-memory game (if one is open) is patched by the
 * caller with `renameProfilesInGame` (src/lib/account/cloud.ts).
 */
import type { Game } from "@/engine";
import { getDb, SYNCED_TABLES, type StoredDeck, type StoredProfile, type TcgDb } from "@/lib/db";
import {
  MERGE_COLLECTIONS,
  clearLocalAccountData,
  wipeLocalData,
  type DataSnapshot,
  type MergeCollection,
} from "./localData";
import { countRows, type RowIds } from "./localOnly";
import { ENTITLEMENT_CACHE_KEY } from "@/lib/entitlements/cache";
import { renameProfilesInSetups } from "@/lib/setups/repo";
import { jsonEqual } from "@/lib/sync/json";
import type { SyncItem } from "@/lib/sync/types";

export type MergeChoice = "merge" | "cloudOnly";

export type MergeReason = "id" | "name" | "localOnly" | "remoteOnly";
export interface MergeOutcome {
  collection: MergeCollection;
  /** id after the merge */
  id: string;
  localId?: string;
  reason: MergeReason;
  winner: "local" | "remote" | "same";
}

export interface MergePlan {
  hasLocal: boolean;
  hasRemote: boolean;
  /** Both sides have data (or the data here is someone else's): ask before doing anything. */
  needsChoice: boolean;
  /** The data on this device was last used with a different account. */
  otherAccount: boolean;
  /** What "cloudOnly" would delete although no account is known to have it. */
  unsaved: RowIds;
  /** Local profile ids to rewrite to the matching cloud profile id (normalized-name match). */
  profileRenames: { from: string; to: string }[];
  outcomes: MergeOutcome[];
  counts: { local: number; remote: number };
  /** The rows on this device (all the user's rows, including ones that never sync). */
  here: RowIds;
}

/** Collections whose documents count as "user data" (settings always exist, so they don't). */
const DATA_COLLECTIONS: MergeCollection[] = [
  "profiles",
  "decks",
  "presets",
  "setups",
  "records",
  "art",
];

const live = (items: SyncItem[]) => items.filter((i) => !i.deleted);

function winner(local: SyncItem, remote: SyncItem): MergeOutcome["winner"] {
  if (!remote.deleted && jsonEqual(local.data, remote.data)) return "same";
  return remote.updatedAt > local.updatedAt ? "remote" : "local";
}

export interface PlanOptions {
  otherAccount?: boolean;
  /** Rows here without a known copy in an account. Default: every synced row. */
  localOnly?: RowIds;
}

/** What "cloudOnly" deletes and can't be downloaded from an account again. */
function unsavedRows(outcomes: MergeOutcome[], local: DataSnapshot, opts: PlanOptions): RowIds {
  const same = new Set(
    outcomes.filter((o) => o.winner === "same").map((o) => `${o.collection}/${o.localId ?? o.id}`),
  );
  const out: RowIds = {};
  for (const table of SYNCED_TABLES) {
    // A guest's own history and images that were never uploaded stay (clearLocalAccountData).
    if (!opts.otherAccount && table === "records") continue;
    const here = local[table].map((i) => i.id);
    const all = !opts.otherAccount || !opts.localOnly ? here : (opts.localOnly[table] ?? []);
    const ids = all.filter((id) => !same.has(`${table}/${id}`));
    if (ids.length) out[table] = ids;
  }
  return out;
}

export function planMerge(
  local: DataSnapshot,
  remote: DataSnapshot,
  opts: PlanOptions = {},
): MergePlan {
  const countOf = (s: DataSnapshot) => DATA_COLLECTIONS.reduce((n, c) => n + live(s[c]).length, 0);
  const counts = { local: countOf(local), remote: countOf(remote) };
  const here: RowIds = {};
  for (const table of SYNCED_TABLES) {
    // Rows that never sync (images over the quota) belong to the other person as well.
    const extra = opts.otherAccount ? (opts.localOnly?.[table] ?? []) : [];
    const ids = new Set([...local[table].map((i) => i.id), ...extra]);
    if (ids.size) here[table] = [...ids];
  }
  if (opts.otherAccount) counts.local = countRows(here);
  const outcomes: MergeOutcome[] = [];
  const profileRenames: { from: string; to: string }[] = [];

  // Profiles first: id match, then normalized-name match among unmatched live cloud profiles.
  const remoteProfiles = new Map(remote.profiles.map((p) => [p.id, p]));
  const claimed = new Set<string>();
  const unmatched: SyncItem[] = [];
  for (const lp of local.profiles) {
    const rp = remoteProfiles.get(lp.id);
    if (rp) {
      claimed.add(rp.id);
      outcomes.push({ collection: "profiles", id: lp.id, reason: "id", winner: winner(lp, rp) });
    } else unmatched.push(lp);
  }
  for (const lp of unmatched) {
    const name = String(lp.data.normalizedName ?? "");
    const rp = live(remote.profiles).find(
      (p) => !claimed.has(p.id) && name !== "" && p.data.normalizedName === name,
    );
    if (rp) {
      claimed.add(rp.id);
      profileRenames.push({ from: lp.id, to: rp.id });
      outcomes.push({
        collection: "profiles",
        id: rp.id,
        localId: lp.id,
        reason: "name",
        winner: winner(lp, rp),
      });
    } else
      outcomes.push({ collection: "profiles", id: lp.id, reason: "localOnly", winner: "local" });
  }
  for (const rp of live(remote.profiles))
    if (!claimed.has(rp.id))
      outcomes.push({ collection: "profiles", id: rp.id, reason: "remoteOnly", winner: "remote" });

  for (const c of MERGE_COLLECTIONS) {
    if (c === "profiles") continue;
    const rmap = new Map(remote[c].map((i) => [i.id, i]));
    for (const li of local[c]) {
      const ri = rmap.get(li.id);
      outcomes.push(
        ri
          ? { collection: c, id: li.id, reason: "id", winner: winner(li, ri) }
          : { collection: c, id: li.id, reason: "localOnly", winner: "local" },
      );
    }
    const lids = new Set(local[c].map((i) => i.id));
    for (const ri of live(remote[c]))
      if (!lids.has(ri.id))
        outcomes.push({ collection: c, id: ri.id, reason: "remoteOnly", winner: "remote" });
  }

  const hasLocal = counts.local > 0;
  const hasRemote = counts.remote > 0;
  return {
    hasLocal,
    hasRemote,
    needsChoice: hasLocal && (hasRemote || opts.otherAccount === true),
    otherAccount: opts.otherAccount === true,
    unsaved: unsavedRows(outcomes, local, opts),
    profileRenames,
    outcomes,
    counts,
    here,
  };
}

export interface ExecuteOptions {
  db?: TcgDb;
}

/** Apply the local side of a plan. Afterwards start sync (it does the per-id LWW). */
export async function executeMerge(
  plan: MergePlan,
  choice: MergeChoice,
  opts: ExecuteOptions = {},
): Promise<void> {
  const db = opts.db ?? getDb();
  if (choice === "cloudOnly") {
    // Only settings left behind by the other account: no need to clear the whole device.
    // (The entitlement cache already belongs to the new account; its uid is checked on use.)
    if (plan.otherAccount && plan.hasLocal)
      await wipeLocalData({ keepKv: [ENTITLEMENT_CACHE_KEY] }, db);
    else await clearLocalAccountData({}, db);
    return;
  }
  if (plan.otherAccount) await detachArt(db);
  if (!plan.profileRenames.length) return;
  const renames = new Map<string, string>();
  await db.transaction("rw", [db.profiles, db.decks, db.records, db.games, db.setups], async () => {
    for (const { from, to } of plan.profileRenames) {
      const row = await db.profiles.get(from);
      if (!row) continue;
      renames.set(from, to);
      const next: StoredProfile = { ...row, id: to };
      await db.profiles.delete(from);
      await db.profiles.put(next);
      const decks = await db.decks.where("profileId").equals(from).toArray();
      for (const d of decks) await db.decks.put({ ...d, profileId: to } satisfies StoredDeck);
    }
    if (!renames.size) return;
    // Saved setups ("Presets") keep loading the merged profile on their seats.
    await renameProfilesInSetups(renames, db);
    // B-7: records keep pointing at the merged profile (stats identity p:<profileId>).
    for (const r of await db.records.toArray()) {
      const next = renameInRecord(r as unknown as Record<string, unknown>, renames);
      if (next) await db.records.put(next as unknown as typeof r);
    }
    for (const g of await db.games.toArray()) {
      if (!g.game || !Array.isArray((g.game as Partial<Game>).seats)) continue;
      const game = renameProfilesInGame(g.game, renames);
      if (game !== g.game) await db.games.put({ ...g, game });
    }
  });
}

/**
 * Images uploaded by the other account live in its storage: keep the ones stored on this device
 * (they are uploaded again for the new account) and drop those that are only listed here.
 */
async function detachArt(db: TcgDb): Promise<void> {
  await db.transaction("rw", db.art, async () => {
    for (const row of await db.art.toArray()) {
      if (typeof row.meta?.storagePath !== "string") continue;
      const { storagePath: _path, remoteOnly: _remote, ...meta } = row.meta;
      if (row.blob?.size) await db.art.put({ ...row, meta });
      else await db.art.delete(row.id);
    }
  });
}

type Renames = ReadonlyMap<string, string>;

function renameList<T>(list: unknown, renames: Renames, extra?: (o: T, to: string) => T) {
  if (!Array.isArray(list)) return null;
  let changed = false;
  const out = list.map((x: unknown) => {
    const o = x as { profileId?: unknown };
    const to = typeof o?.profileId === "string" ? renames.get(o.profileId) : undefined;
    if (!to) return x;
    changed = true;
    const next = { ...(x as object), profileId: to } as T;
    return extra ? extra(next, to) : next;
  });
  return changed ? out : null;
}

/** A record row with merged profile ids (null when it references none of them). */
export function renameInRecord(
  row: Record<string, unknown>,
  renames: Renames,
): Record<string, unknown> | null {
  const players = renameList<{ identity?: string }>(row.players, renames, (p, to) => ({
    ...p,
    identity: `p:${to}`,
  }));
  const seats = renameList(row.seats, renames);
  if (!players && !seats) return null;
  return { ...row, ...(players ? { players } : {}), ...(seats ? { seats } : {}) };
}

/** The game with merged profile ids on its seats (the same object when unchanged). */
export function renameProfilesInGame(game: Game, renames: Renames): Game {
  const seats = renameList<Game["seats"][number]>(game.seats, renames);
  return seats ? { ...game, seats: seats as Game["seats"] } : game;
}
