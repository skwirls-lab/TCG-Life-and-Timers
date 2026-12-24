// @req REL-001 @req GAME-016
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TcgDb } from "./db";
import { releaseWhenFrozen } from "./pageCache";

function fakePage() {
  const target = new EventTarget();
  const reload = vi.fn();
  const fire = (type: string, persisted: boolean) =>
    target.dispatchEvent(Object.assign(new Event(type), { persisted }));
  return {
    win: Object.assign(target, { location: { reload } }) as unknown as Window,
    reload,
    fire,
  };
}

const dbs: TcgDb[] = [];
async function open(name: string, win?: Window) {
  const db = new TcgDb(name);
  dbs.push(db);
  if (win) releaseWhenFrozen(db, win);
  await db.open();
  return db;
}

/** A transaction on kv that is still running when `gate` is pending (as in a frozen page). */
function stuckRead(db: TcgDb) {
  let started = () => {};
  const running = new Promise<void>((r) => (started = r));
  let stop = false;
  const done = db.transaction("r", db.kv, async () => {
    while (!stop) {
      await db.kv.count();
      started();
    }
  });
  return { running, done, finish: () => (stop = true) };
}

describe("releaseWhenFrozen", () => {
  afterEach(async () => {
    for (const db of dbs.splice(0)) {
      db.close();
      await db.delete();
    }
  });

  it("frees the tables for the next page when a page is frozen mid-transaction", async () => {
    const page = fakePage();
    const old = await open("freeze-1", page.win);
    const next = await open("freeze-1");
    const read = stuckRead(old);
    const outcome = read.done.then(
      () => "finished",
      (e: Error) => e.name,
    );
    await read.running;

    let saved = false;
    const save = next.kv.put({ key: "a", value: 1 }).then(() => (saved = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(saved).toBe(false); // the running transaction holds the lock

    page.fire("pagehide", true);
    await save;
    expect(saved).toBe(true);
    expect(await outcome).toBe("AbortError");

    // Coming back to the frozen page starts it afresh: its reads were cut short.
    page.fire("pageshow", true);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("leaves transactions alone on a normal unload", async () => {
    const page = fakePage();
    const db = await open("freeze-2", page.win);
    const read = stuckRead(db);
    await read.running;
    page.fire("pagehide", false);
    read.finish();
    await expect(read.done).resolves.toBeUndefined();
  });

  it("a page frozen while idle is simply shown again", async () => {
    const page = fakePage();
    const db = await open("freeze-3", page.win);
    await db.kv.put({ key: "a", value: 1 });
    page.fire("pagehide", true);
    page.fire("pageshow", true);
    expect(page.reload).not.toHaveBeenCalled();
    expect(await db.kv.count()).toBe(1);
  });
});
