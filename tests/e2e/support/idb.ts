import { expect, type Page } from "@playwright/test";

/** The app creates its database; opening it any earlier would leave an empty one behind. */
async function appDb(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "tcg-life")),
    )
    .toBe(true);
}

/** Write rows straight into the app's IndexedDB. */
export async function idbPut(page: Page, stores: Record<string, unknown[]>) {
  await appDb(page);
  await page.evaluate(async (stores) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("tcg-life");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(Object.keys(stores), "readwrite");
      for (const [store, rows] of Object.entries(stores))
        for (const row of rows) tx.objectStore(store).put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, stores);
}

export async function idbAll<T>(page: Page, store: string): Promise<T[]> {
  await appDb(page);
  return page.evaluate(async (store) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("tcg-life");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rows = await new Promise<unknown[]>((resolve) => {
      const r = db.transaction(store, "readonly").objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result as unknown[]);
      r.onerror = () => resolve([]);
    });
    db.close();
    return rows as never;
  }, store);
}

const COLORS = ["#f472b6", "#60a5fa", "#facc15", "#34d399"];

export function profileRow(id: string, name: string, o: Record<string, unknown> = {}) {
  return {
    id,
    name,
    normalizedName: name.toLowerCase(),
    color: COLORS[0],
    contrast: false,
    updatedAt: 1,
    schemaVersion: 1,
    ...o,
  };
}

export function deckRow(
  id: string,
  profileId: string,
  name: string,
  commanders: string[],
  o: Record<string, unknown> = {},
) {
  return {
    id,
    profileId,
    name,
    commanders,
    presetId: "mtg.commander",
    updatedAt: 1,
    schemaVersion: 1,
    ...o,
  };
}

export interface PlayedSeat {
  name: string;
  profileId?: string;
  deckId?: string;
  commanders?: string[];
}

/** A finished Commander game; a higher `n` is a later game. The first player won. */
export function gameRow(n: number, seats: PlayedSeat[]) {
  const endedAt = 1_700_000_000_000 + n * 86_400_000;
  return {
    id: `past-${n}`,
    schemaVersion: 1,
    presetId: "mtg.commander",
    presetName: "Commander",
    game: "Magic: The Gathering",
    startedAt: endedAt - 3_600_000,
    endedAt,
    createdAt: endedAt,
    updatedAt: endedAt,
    durationMs: 3_600_000,
    wallMs: 3_600_000,
    playerCount: seats.length,
    primaryCounterId: "mtg.life",
    primaryCounterName: "Life",
    startValue: 40,
    turns: 10,
    rounds: 3,
    turnTracking: false,
    timerMode: "off",
    outcome: "win",
    winners: ["s1"],
    eliminations: [],
    commanderDamage: [],
    changes: 20,
    seats: seats.map((s, i) => ({
      name: s.name,
      winner: i === 0,
      ...(s.profileId ? { profileId: s.profileId } : {}),
    })),
    players: seats.map((s, i) => ({
      seatId: `s${i + 1}`,
      name: s.name,
      identity: s.profileId ? `p:${s.profileId}` : `n:${s.name.toLowerCase()}`,
      commanders: s.commanders ?? [],
      color: COLORS[i],
      seatIndex: i,
      winner: i === 0,
      finals: {},
      primary: 10,
      commanderDamageDealt: 0,
      ...(s.profileId ? { profileId: s.profileId } : {}),
      ...(s.deckId ? { deckId: s.deckId } : {}),
    })),
  };
}
