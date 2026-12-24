/**
 * Per-document reconciliation (SYNC-002): three-way comparison of the local document, the remote
 * document and the "shadow" (what both sides agreed on at the last successful sync).
 *
 * - Only one side changed since the shadow → that side wins.
 * - Both changed → the newest edit wins (remote server time vs the local edit time); ties go to
 *   the local side (it is the one the user is looking at). With `merge` (settings) the two
 *   versions are combined instead.
 * - A row missing locally counts as deleted only when the user deleted it (`deletedAt`). A row
 *   lost any other way is taken from the cloud again.
 * - Deletes are tombstones; a remote hard delete (document vanished after we had seen it) wins.
 * - Write-once collections (game records, SYNC-003) never push updates, only creates/tombstones.
 */
import { jsonEqual } from "./json";
import type { CollectionSpec, JsonObject, SyncItem } from "./types";

export interface ShadowEntry {
  data: JsonObject;
  deleted: boolean;
  parent?: string;
  /** local updatedAt at the last sync */
  local: number;
  /** remote (server) updatedAt last seen; 0 = written by us but not yet echoed */
  remote: number;
}

export type Decision =
  | { kind: "none"; localChanged: boolean }
  | { kind: "push"; item: SyncItem }
  | {
      kind: "applyRemote";
      item: SyncItem;
      /** remote doc vanished: forget the shadow */ gone: boolean;
    }
  | { kind: "adopt"; item: SyncItem }
  /** Combined from both sides: store `item` locally and push it. */
  | { kind: "merge"; item: SyncItem; remote: SyncItem };

export interface DecideOptions extends Pick<CollectionSpec, "writeOnce" | "noDeletes" | "merge"> {
  now: number;
  /** When the user deleted the (now missing) local row; undefined = they didn't. */
  deletedAt?: number;
  /** Server clock minus this device's clock, in ms (0 = unknown). */
  clockOffset?: number;
}

const HARD_DELETE_TIME = Number.MAX_SAFE_INTEGER;

type Doc = { data: JsonObject; deleted: boolean; parent?: string };

export function sameDoc(a: Doc, b: Doc): boolean {
  return (
    a.deleted === b.deleted &&
    (a.parent ?? null) === (b.parent ?? null) &&
    jsonEqual(a.data, b.data)
  );
}

export function decide(
  id: string,
  local: SyncItem | undefined,
  remote: SyncItem | undefined,
  shadow: ShadowEntry | undefined,
  opts: DecideOptions,
): Decision {
  const gone = !remote && shadow !== undefined && shadow.remote > 0;
  const r: SyncItem | undefined =
    remote ??
    (gone
      ? {
          id,
          parent: shadow.parent,
          deleted: true,
          data: shadow.data,
          updatedAt: HARD_DELETE_TIME,
        }
      : undefined);

  const deleted = !local && !opts.noDeletes && opts.deletedAt !== undefined;
  // The row is gone from this device but nobody deleted it: get it back, never delete it.
  if (!local && !opts.noDeletes && !deleted && shadow && !shadow.deleted) {
    if (r) return { kind: "applyRemote", item: r, gone };
    return { kind: "none", localChanged: false };
  }

  const localChanged = local
    ? !shadow || !sameDoc({ ...local, deleted: false }, shadow)
    : deleted && shadow !== undefined && !shadow.deleted;
  const remoteChanged = r
    ? shadow
      ? r.updatedAt > shadow.remote && !sameDoc(r, shadow)
      : true
    : false;

  const applyRemote = (): Decision => ({ kind: "applyRemote", item: r!, gone });
  // An edit can't be newer than now; the offset puts it on the server's clock.
  const editedAt =
    Math.min(local ? local.updatedAt : (opts.deletedAt ?? opts.now), opts.now) +
    (opts.clockOffset ?? 0);
  const localIsNewer = !r || editedAt >= r.updatedAt;

  const push = (): Decision => {
    if (local) {
      if (opts.writeOnce && r) return { kind: "none", localChanged };
      return { kind: "push", item: { ...local, deleted: false } };
    }
    if (!shadow || shadow.deleted) return { kind: "none", localChanged };
    if (r?.deleted) return { kind: "adopt", item: r };
    return {
      kind: "push",
      item: {
        id,
        parent: shadow.parent,
        deleted: true,
        data: opts.writeOnce && r ? r.data : shadow.data,
        updatedAt: opts.deletedAt ?? opts.now,
      },
    };
  };

  if (!localChanged && !remoteChanged) {
    if (r && !gone && shadow && r.updatedAt > shadow.remote) return { kind: "adopt", item: r };
    return { kind: "none", localChanged: false };
  }

  if (opts.merge && local && remote && !remote.deleted && localChanged) {
    const data = opts.merge(local.data, remote.data, shadow?.data, localIsNewer);
    if (jsonEqual(data, remote.data))
      return jsonEqual(data, local.data)
        ? { kind: "adopt", item: remote }
        : { kind: "applyRemote", item: remote, gone: false };
    return {
      kind: "merge",
      item: { ...local, data, updatedAt: Math.max(local.updatedAt, remote.updatedAt) },
      remote,
    };
  }

  if (localChanged && !remoteChanged) return push();
  if (!localChanged && remoteChanged) return applyRemote();

  // Both sides changed.
  if (local && r && !r.deleted && sameDoc({ ...local, deleted: false }, r)) {
    return { kind: "adopt", item: r };
  }
  if (!local && r!.deleted) return gone ? applyRemote() : { kind: "adopt", item: r! };
  if (opts.writeOnce && r && !r.deleted) return applyRemote();
  return localIsNewer ? push() : applyRemote();
}
