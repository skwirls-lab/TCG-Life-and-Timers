// @req PAY-003
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TcgDb } from "@/lib/db";
import { fakeRemote } from "../../../tests/unit/support/fakeRemote";
import {
  ENTITLEMENT_CACHE_KEY,
  GRACE_MS,
  dexieEntitlementCache,
  parseCache,
  proFromCache,
  type CacheStore,
  type EntitlementCache,
} from "./cache";
import type { ProDetails } from "./details";
import { RENEWAL_CHECK_DELAY_MS, RENEWAL_GRACE_MS } from "./expiry";
import {
  RECHECK_INTERVAL_MS,
  resetPaymentsForTests,
  startPayments,
  useEntitlementSync,
  type AuthView,
} from "./sync";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_800_000_000_000;

function memCache(
  initial: EntitlementCache | null = null,
): CacheStore & { value: EntitlementCache | null } {
  const store = {
    value: initial,
    read: async () => store.value,
    write: async (c: EntitlementCache) => {
      store.value = c;
    },
    clear: async () => {
      store.value = null;
    },
  };
  return store;
}

function harness(
  cached: EntitlementCache | null,
  auth: AuthView = { uid: null, initialized: false },
) {
  const remote = fakeRemote();
  const cache = memCache(cached);
  let state = auth;
  const subs = new Set<() => void>();
  const pro = { value: false };
  const refreshes = { n: 0 };
  let now = T0;
  const session = startPayments({
    remote,
    cache,
    now: () => now,
    authState: () => state,
    subscribeAuth: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    setPro: (p) => (pro.value = p),
    refreshToken: async () => {
      refreshes.n++;
    },
  });
  return {
    remote,
    cache,
    pro,
    session,
    setAuth: (a: AuthView) => {
      state = a;
      for (const cb of subs) cb();
    },
    advance: (ms: number) => (now += ms),
    subs,
    refreshes,
  };
}

const entPath = (uid: string) => `users/${uid}/private/entitlements`;

afterEach(() => resetPaymentsForTests());

describe("entitlement cache (PAY-003)", () => {
  // @req PAY-003
  it("grants Pro for 14 days after the last verification", () => {
    const c = { uid: "u1", pro: true, verifiedAt: T0 };
    expect(GRACE_MS).toBe(14 * DAY);
    expect(proFromCache(c, T0 + 14 * DAY)).toBe(true);
    expect(proFromCache(c, T0 + 14 * DAY + 1)).toBe(false);
    expect(proFromCache(c, T0 - 1)).toBe(false); // clock went backwards: don't trust
    expect(proFromCache(c, T0, "u1")).toBe(true);
    expect(proFromCache(c, T0, "u2")).toBe(false);
    expect(proFromCache(c, T0, null)).toBe(false);
    expect(proFromCache({ ...c, pro: false }, T0)).toBe(false);
    expect(proFromCache(null, T0)).toBe(false);
  });

  it("parses only well-formed cache values", () => {
    expect(parseCache({ uid: "u", pro: true, verifiedAt: 5 })).toEqual({
      uid: "u",
      pro: true,
      verifiedAt: 5,
    });
    for (const bad of [
      null,
      3,
      { uid: 1, pro: true, verifiedAt: 1 },
      { uid: "u", pro: "y", verifiedAt: 1 },
      { uid: "u", pro: true, verifiedAt: Infinity },
    ])
      expect(parseCache(bad)).toBeNull();
  });

  it("persists in Dexie kv", async () => {
    const db = new TcgDb(`pay-cache-${Date.now()}`);
    const cache = dexieEntitlementCache(() => db);
    expect(await cache.read()).toBeNull();
    await cache.write({ uid: "u1", pro: true, verifiedAt: T0 });
    expect(await cache.read()).toEqual({ uid: "u1", pro: true, verifiedAt: T0 });
    expect((await db.kv.get(ENTITLEMENT_CACHE_KEY))?.value).toBeTruthy();
    await cache.clear();
    expect(await cache.read()).toBeNull();
    db.close();
    await db.delete();
  });

  // @req PAY-003
  it("a subscription known to be ending isn't extended by being offline", () => {
    const end = T0 + 2 * DAY;
    const cached = (over: Partial<ProDetails>): EntitlementCache => ({
      uid: "u1",
      pro: true,
      verifiedAt: T0,
      details: {
        plan: "monthly",
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        source: "subscription",
        ...over,
      },
    });
    const stop = end + RENEWAL_GRACE_MS;
    for (const over of [{ cancelAtPeriodEnd: true }, { status: "past_due" }]) {
      expect(proFromCache(cached(over), stop - 1)).toBe(true);
      expect(proFromCache(cached(over), stop)).toBe(false);
    }
    // One that renews keeps the full 14 days: offline, a renewal can't be seen.
    expect(proFromCache(cached({ status: "active" }), T0 + 14 * DAY)).toBe(true);
  });
});

describe("startPayments (T7.2)", () => {
  // @req PAY-003
  it("mirrors the server entitlement doc and caches each verification", async () => {
    const h = harness(null);
    await h.session.ready;
    expect(h.pro.value).toBe(false);
    h.setAuth({ uid: "u1", initialized: true });
    expect(h.remote.listeners.map((l) => l.path)).toEqual([entPath("u1")]);

    h.remote.serverWrite(entPath("u1"), { pro: true, source: "subscription" }, true);
    expect(h.pro.value).toBe(false); // cached snapshots don't verify
    h.remote.serverWrite(entPath("u1"), { pro: true, source: "subscription" });
    expect(h.pro.value).toBe(true);
    expect(h.cache.value).toEqual({
      uid: "u1",
      pro: true,
      verifiedAt: T0,
      details: {
        plan: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        source: "subscription",
      },
    });

    h.advance(DAY);
    h.remote.serverWrite(entPath("u1"), { pro: false, source: "none" });
    expect(h.pro.value).toBe(false);
    expect(h.cache.value).toEqual({ uid: "u1", pro: false, verifiedAt: T0 + DAY });

    h.setAuth({ uid: "u1", initialized: true }); // same user: listener kept
    expect(h.remote.listeners).toHaveLength(1);
  });

  // @req PAY-002
  it("mirrors the plan details (and caches them for offline), clearing them when Pro ends", async () => {
    const details: ProDetails[] = [];
    const h = harness(null);
    resetPaymentsForTests();
    const session = startPayments({
      remote: h.remote,
      cache: h.cache,
      now: () => T0,
      authState: () => ({ uid: "u1", initialized: true }),
      subscribeAuth: () => () => {},
      setPro: () => {},
      setDetails: (d) => d && details.push(d),
      refreshToken: async () => {},
    });
    await session.ready;
    const end = T0 + 30 * DAY;
    h.remote.serverWrite(entPath("u1"), {
      pro: true,
      source: "subscription",
      plan: "monthly",
      currentPeriodEnd: end,
      cancelAtPeriodEnd: true,
    });
    expect(details.at(-1)).toEqual({
      plan: "monthly",
      currentPeriodEnd: end,
      cancelAtPeriodEnd: true,
      source: "subscription",
    });
    expect(h.cache.value?.details?.plan).toBe("monthly");
    h.remote.serverWrite(entPath("u1"), { pro: false, source: "none" });
    expect(h.cache.value).not.toHaveProperty("details");
    session.stop();

    // Offline start-up: the cached details come back with the cached Pro.
    const set: (ProDetails | null)[] = [];
    const cached = memCache({
      uid: "u1",
      pro: true,
      verifiedAt: T0,
      details: {
        plan: "yearly",
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        source: "subscription",
      },
    });
    const offline = startPayments({
      remote: h.remote,
      cache: cached,
      now: () => T0 + DAY,
      authState: () => ({ uid: null, initialized: false }),
      subscribeAuth: () => () => {},
      setPro: () => {},
      setDetails: (d) => set.push(d),
      refreshToken: async () => {},
    });
    await offline.ready;
    expect(set.at(-1)?.plan).toBe("yearly");
  });

  // @req PAY-003
  it("keeps a verified Pro offline within the grace period, not after", async () => {
    const fresh = harness({ uid: "u1", pro: true, verifiedAt: T0 - 13 * DAY });
    await fresh.session.ready;
    expect(fresh.pro.value).toBe(true); // before auth is known (offline start-up)
    fresh.setAuth({ uid: "u1", initialized: true });
    expect(fresh.pro.value).toBe(true);
    fresh.remote.listeners[0]!.error(new Error("unavailable"));
    expect(fresh.pro.value).toBe(true); // listener failure keeps the cached state
    fresh.session.stop();

    const stale = harness({ uid: "u1", pro: true, verifiedAt: T0 - 15 * DAY });
    await stale.session.ready;
    expect(stale.pro.value).toBe(false);
  });

  it("drops Pro on sign-out and when another user signs in", async () => {
    const h = harness({ uid: "u1", pro: true, verifiedAt: T0 }, { uid: "u1", initialized: true });
    await h.session.ready;
    expect(h.pro.value).toBe(true);
    h.setAuth({ uid: "u2", initialized: true });
    expect(h.pro.value).toBe(false);
    expect(h.remote.listeners.map((l) => l.path)).toEqual([entPath("u2")]);
    h.remote.serverWrite(entPath("u1"), { pro: true }); // old listener is gone
    expect(h.pro.value).toBe(false);
    h.setAuth({ uid: null, initialized: true });
    expect(h.pro.value).toBe(false);
    expect(h.remote.listeners).toHaveLength(0);
  });

  // @req PAY-003
  it("B-4: force-refreshes the ID token when the server flips pro (claims apply at once)", async () => {
    const h = harness(null, { uid: "u1", initialized: true });
    await h.session.ready;
    h.remote.serverWrite(entPath("u1"), { pro: false, source: "none" });
    expect(h.refreshes.n).toBe(0); // first snapshot, not pro: nothing changed
    h.remote.serverWrite(entPath("u1"), { pro: true, source: "subscription" });
    expect(h.refreshes.n).toBe(1);
    h.remote.serverWrite(entPath("u1"), { pro: true, source: "subscription" });
    expect(h.refreshes.n).toBe(1);
    h.remote.serverWrite(entPath("u1"), { pro: false, source: "none" }, true); // cached: ignored
    expect(h.refreshes.n).toBe(1);
    h.remote.serverWrite(entPath("u1"), { pro: false, source: "none" });
    expect(h.refreshes.n).toBe(2);
  });

  describe("when the renewal date has passed", () => {
    const end = T0 + 30 * DAY;
    const active = {
      pro: true,
      source: "subscription",
      plan: "monthly",
      status: "active",
      currentPeriodEnd: end,
      cancelAtPeriodEnd: false,
    };
    /** A signed-in session on a clock the fake timers move. */
    async function start(at: number, recheck: () => Promise<unknown>) {
      vi.useFakeTimers({ now: at, toFake: ["setTimeout", "clearTimeout", "Date"] });
      const remote = fakeRemote();
      const cache = memCache();
      const seen = { pro: false, failed: false, rechecks: 0 };
      const session = startPayments({
        remote,
        cache,
        now: () => Date.now(),
        authState: () => ({ uid: "u1", initialized: true }),
        subscribeAuth: () => () => {},
        setPro: (p) => (seen.pro = p),
        setDetails: (_d, failed) => (seen.failed = failed),
        refreshToken: async () => {},
        recheck: () => {
          seen.rechecks++;
          return recheck();
        },
      });
      await session.ready;
      const write = (doc: Record<string, unknown>) => {
        remote.docs.delete(entPath("u1")); // the server replaces the doc
        remote.serverWrite(entPath("u1"), doc);
      };
      return { write, cache, seen, tick: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
    }
    afterEach(() => vi.useRealTimers());

    // @req PAY-003
    it("asks the server shortly after it, and a real renewal carries on", async () => {
      const renewed = { ...active, currentPeriodEnd: end + 30 * DAY };
      const s = await start(end - 20 * DAY, async () => s.write(renewed));
      s.write(active);
      await s.tick(20 * DAY + RENEWAL_CHECK_DELAY_MS - 1);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 0 });
      await s.tick(1);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 1 });
      await s.tick(10 * DAY);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 1 });
    });

    // @req PAY-003
    it("a missed cancellation ends Pro: the server's answer, or 3 days at the latest", async () => {
      const s = await start(end + DAY, async () => s.write({ pro: false, source: "none" }));
      s.write(active);
      expect(s.seen.pro).toBe(true);
      await s.tick(0);
      expect(s.seen).toMatchObject({ pro: false, rechecks: 1 });
      expect(s.cache.value).toMatchObject({ pro: false });
    });

    it("an expired doc isn't Pro even before the server answers, and recovers", async () => {
      const renewed = { ...active, currentPeriodEnd: end + 30 * DAY };
      const s = await start(end + RENEWAL_GRACE_MS, async () => s.write(renewed));
      s.write(active);
      expect(s.seen).toMatchObject({ pro: false, rechecks: 0 });
      await s.tick(0);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 1 });
    });

    it("asks at most once an hour; without an answer (offline) nothing is taken away", async () => {
      let online = false;
      const s = await start(end + RENEWAL_GRACE_MS - RECHECK_INTERVAL_MS, () =>
        online ? Promise.resolve() : Promise.reject(new Error("offline")),
      );
      s.write(active);
      await s.tick(RECHECK_INTERVAL_MS - 1);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 1 });
      await s.tick(RECHECK_INTERVAL_MS);
      expect(s.seen).toMatchObject({ pro: true, rechecks: 2 });
      online = true; // the server confirms: nothing newer in Stripe
      await s.tick(RECHECK_INTERVAL_MS);
      expect(s.seen).toMatchObject({ pro: false, rechecks: 3 });
    });

    // @req PAY-003
    it("a failed payment is passed on, with Pro (grace) and without", async () => {
      const s = await start(end + DAY, async () => undefined);
      s.write({ ...active, status: "past_due" });
      expect(s.seen).toMatchObject({ pro: true, failed: true });
      await s.tick(DAY);
      expect(s.seen.rechecks).toBe(0); // nothing to ask before the grace is over
      s.write({ pro: false, source: "none", status: "unpaid" });
      expect(s.seen).toMatchObject({ pro: false, failed: true });
      s.write(active);
      expect(s.seen).toMatchObject({ pro: true, failed: false });
    });
  });

  it("is idempotent and stoppable", async () => {
    const h = harness(null);
    expect(startPayments()).toBe(h.session);
    h.session.stop();
    expect(h.subs.size).toBe(0);
    h.setAuth({ uid: "u1", initialized: true });
    expect(h.remote.listeners).toHaveLength(0);
  });

  it("does nothing if stopped before the cache is read", async () => {
    const h = harness({ uid: "u1", pro: true, verifiedAt: T0 });
    h.session.stop();
    await h.session.ready;
    expect(h.pro.value).toBe(false);
  });

  it("survives cache read/write failures", async () => {
    const remote = fakeRemote();
    const setPro = vi.fn();
    const s = startPayments({
      remote,
      cache: {
        read: () => Promise.reject(new Error("idb")),
        write: () => Promise.reject(new Error("idb")),
        clear: async () => {},
      },
      now: () => T0,
      authState: () => ({ uid: "u9", initialized: true }),
      subscribeAuth: () => () => {},
      setPro,
    });
    await s.ready;
    remote.serverWrite(entPath("u9"), { pro: true });
    expect(setPro).toHaveBeenLastCalledWith(true);
  });

  it("useEntitlementSync starts the default session when cloud is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "1");
    try {
      renderHook(() => useEntitlementSync());
      const s = startPayments();
      await s.ready;
      expect(startPayments()).toBe(s);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("useEntitlementSync does not start without cloud config", () => {
    renderHook(() => useEntitlementSync());
    const h = harness(null);
    expect(startPayments()).toBe(h.session); // the hook did not start its own session first
  });
});
