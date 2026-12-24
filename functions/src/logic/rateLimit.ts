/**
 * Per-user rate limits of the payment callables: one small server-only document,
 * `users/{uid}/private/limits` = { [kind]: recent call times (epoch ms) }, checked and updated in
 * a transaction. One read and one write per call, no Stripe call when over the limit. The number
 * of stored times is bounded by the largest window's `max`.
 */
export interface RateWindow {
  ms: number;
  /** Calls allowed within `ms`. */
  max: number;
}

const MINUTE = 60_000;
/** "Restore purchases" and the app's own check after a renewal date: once per 30 s. */
export const REFRESH_INTERVAL_MS = 30_000;

export const RATE_LIMITS = {
  checkout: [{ ms: 10 * MINUTE, max: 10 }],
  portal: [{ ms: 10 * MINUTE, max: 10 }],
  refresh: [
    { ms: REFRESH_INTERVAL_MS, max: 1 },
    { ms: 60 * MINUTE, max: 20 },
  ],
} as const satisfies Record<string, readonly RateWindow[]>;
export type RateLimitKind = keyof typeof RATE_LIMITS;

export const limitsDocPath = (uid: string) => `users/${uid}/private/limits`;

interface Snap {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}
interface Ref {
  get(): Promise<Snap>;
}
export interface RateLimitFirestore {
  doc(path: string): Ref;
  runTransaction<T>(
    fn: (tx: {
      get(ref: Ref): Promise<Snap>;
      set(ref: Ref, data: Record<string, unknown>, options: { merge: true }): unknown;
    }) => Promise<T>,
  ): Promise<T>;
}

/** Pure: the call times to keep when a call at `now` is allowed, or null when it is refused. */
export function takeSlot(
  previous: unknown,
  now: number,
  windows: readonly RateWindow[],
): number[] | null {
  const longest = Math.max(...windows.map((w) => w.ms));
  // Times in the future (a clock that went backwards) never block anyone.
  const recent = (Array.isArray(previous) ? previous : []).filter(
    (t): t is number => typeof t === "number" && t <= now && now - t < longest,
  );
  for (const w of windows) if (recent.filter((t) => now - t < w.ms).length >= w.max) return null;
  return [...recent, now];
}

/** true when the call may go ahead (and is counted). */
export async function allowCall(
  firestore: RateLimitFirestore,
  uid: string,
  kind: RateLimitKind,
  now: number,
): Promise<boolean> {
  const ref = firestore.doc(limitsDocPath(uid));
  return firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const times = takeSlot(snap.exists ? snap.data()?.[kind] : undefined, now, RATE_LIMITS[kind]);
    if (!times) return false;
    tx.set(ref, { [kind]: times }, { merge: true });
    return true;
  });
}
