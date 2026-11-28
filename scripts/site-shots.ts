/**
 * Screenshots for the marketing site (site/img/), taken from the app's test build so they show
 * the real app with deterministic data (test hooks: src/state/testHooks.ts, /dev/history).
 *
 *   npm run build:test            once (out-test/)
 *   npm run site:shots            starts the Hosting emulator on SHOTS_PORT (default 3322) unless a
 *                                 server already answers there, takes the shots, stops it again
 *
 * Writes WebP files (phone portrait 360×740 and one landscape 740×360, at 2× density) plus the
 * 1200×630 Open Graph PNG. The page references them by name with fixed width/height, so keep the
 * sizes when changing a shot.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";

const PORT = Number(process.env.SHOTS_PORT ?? 3322);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = resolve("site/img");
const T0 = new Date("2026-03-01T18:00:00Z").getTime();
const NAMES = "Ann,Ben,Cid,Dee";
const PORTRAIT = { width: 360, height: 740 };
const LANDSCAPE = { width: 740, height: 360 };
const SCALE = 2;
/** Skips the cookie/consent and welcome noise: none is configured in the test build. */
const BOARD = `/play?quick=mtg.commander&players=4&seed=7&names=${NAMES}&s.hideSystemBars=0`;
const CLOCK = "t.mode=bankDelay&t.bankMs=1500000&t.delayMs=5000";

async function up(): Promise<boolean> {
  try {
    return (await fetch(BASE)).ok;
  } catch {
    return false;
  }
}

async function startServer(): Promise<ChildProcess | null> {
  if (await up()) return null;
  if (!existsSync("out-test/index.html")) throw new Error("out-test/ missing: npm run build:test");
  const child = spawn(
    resolve("node_modules/.bin/tsx"),
    ["scripts/serve-hosting.ts", "--dir", "out-test", "--port", String(PORT)],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 120; i++) {
    if (await up()) return child;
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill("SIGTERM");
  throw new Error(`the Hosting emulator did not start on ${BASE}`);
}

async function newPage(browser: Browser, viewport = PORTRAIT): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport,
    deviceScaleFactor: SCALE,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  return ctx.newPage();
}

/** `<name>.webp` at 2× and `<name>-1x.webp` at 1× (the page's srcset picks one). */
async function save(page: Page, name: string, quality = 72): Promise<void> {
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  const { width = 0 } = await sharp(png).metadata();
  await sharp(png)
    .webp({ quality, effort: 6 })
    .toFile(join(OUT, `${name}.webp`));
  await sharp(png)
    .resize({ width: Math.round(width / SCALE) })
    .webp({ quality: quality + 6, effort: 6 })
    .toFile(join(OUT, `${name}-1x.webp`));
  console.log(`site/img/${name}.webp, site/img/${name}-1x.webp`);
}

async function menuTap(page: Page, id: string): Promise<void> {
  if ((await page.getByTestId("center-menu").count()) > 0) {
    await page.getByTestId("center-menu").click();
    await expect(page.getByTestId("center-menu-panel")).toBeVisible();
  }
  await page.getByTestId(id).click();
}

/** A Commander game a few turns in: some damage, a monarch, clocks running. */
async function boardInProgress(page: Page, extra = ""): Promise<string[]> {
  await page.clock.install({ time: T0 });
  await page.goto(`${BOARD}&${CLOCK}${extra}`);
  await expect(page.getByTestId("seat-0")).toBeVisible();
  await page.clock.pauseAt(T0 + 5_000);
  const ids = await page.evaluate(() =>
    window.__tcg!.getState().session!.game.seats.map((s) => s.id),
  );
  const life = (i: number, delta: number) => ({
    type: "COUNTER_ADD",
    counterId: "mtg.life",
    seatId: ids[i],
    delta,
  });
  const actions = [
    life(0, -7),
    life(1, -12),
    life(2, -3),
    life(3, -7),
    {
      type: "CMD_DAMAGE_ADD",
      targetSeatId: ids[3],
      sourceSeatId: ids[1],
      sourceIndex: 0,
      delta: 9,
    },
    { type: "TOKEN_GIVE", counterId: "mtg.monarch", seatId: ids[2] },
  ];
  // No helper functions inside evaluate: tsx would wrap them in a `__name` call the page lacks.
  await page.evaluate((list) => {
    for (const a of list) window.__tcg!.dispatch(a as never);
  }, actions);
  await menuTap(page, "timer-start");
  await page.clock.runFor(83_000);
  return ids;
}

async function shotBoard(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await boardInProgress(page);
  await save(page, "board");
  await page.context().close();
}

async function shotRespond(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  const ids = await boardInProgress(page);
  const active = await page.evaluate(() => {
    const g = window.__tcg!.getState().session!.game;
    return g.seats.findIndex((s) => s.id === g.turn.activeSeat);
  });
  const responder = (active + 2) % ids.length;
  await page.getByTestId(`seat-${responder}-respond`).click();
  await page.clock.runFor(12_000);
  await expect(page.getByTestId(`seat-${(active + 1) % ids.length}-banner`)).toBeVisible();
  await save(page, "respond");
  await page.context().close();
}

async function shotLandscape(browser: Browser): Promise<void> {
  const page = await newPage(browser, LANDSCAPE);
  await boardInProgress(page);
  await save(page, "board-landscape");
  const png = await page.screenshot({ animations: "disabled" });
  // Open Graph / Twitter card: the landscape board on the brand background, 1200×630.
  const board = await sharp(png).resize({ width: 1104, height: 537, fit: "cover" }).toBuffer();
  await sharp({
    create: { width: 1200, height: 630, channels: 3, background: "#0b0d12" },
  })
    .composite([{ input: board, left: 48, top: 46 }])
    .png({ compressionLevel: 9, palette: true, quality: 85 })
    .toFile(join(OUT, "og.png"));
  console.log("site/img/og.png");
  await page.context().close();
}

/** The weekly pod saved as a preset, on the launcher (one tap starts it). */
async function shotPresets(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await page.goto("/");
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "tcg-life")),
    )
    .toBe(true);
  const pod = NAMES.split(",");
  const colors = ["#f472b6", "#60a5fa", "#facc15", "#34d399"];
  const setup = (id: string, name: string, order: number, players: string[]) => ({
    id,
    schemaVersion: 1,
    name,
    presetId: "mtg.commander",
    presetName: "Commander",
    config: {
      startOverrides: { "mtg.life": 40 },
      thresholdOverrides: {},
      timer: { mode: "bankDelay", bankMs: 1_500_000, delayMs: 5000, seatExtraMs: {} },
    },
    seats: players.map((n, i) => ({ name: n, color: colors[i % 4], commanders: [] })),
    firstPlayerRule: "random",
    commanderArt: true,
    order,
    createdAt: 1,
    updatedAt: 1,
  });
  await page.evaluate(
    async (rows) => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open("tcg-life");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise<void>((res, rej) => {
        const tx = db.transaction("setups", "readwrite");
        for (const row of rows) tx.objectStore("setups").put(row);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    [
      setup("s-friday", "Friday Commander", 0, pod),
      setup("s-duel", "Lunch duel", 1, pod.slice(0, 2)),
    ],
  );
  await page.reload();
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect(page.getByText("Friday Commander").first()).toBeVisible();
  await page.waitForTimeout(400);
  await save(page, "presets");
  await page.context().close();
}

/** Past games with the 26 stats fixtures: the Players tab (win rates). */
async function shotHistory(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await page.goto("/dev/history?fixtures=1");
  await expect(page.getByTestId("harness-ready")).toHaveText("ready");
  await page.goto("/history");
  await page.getByTestId("history-segment-past").click();
  await expect(page.getByTestId("game-card")).toHaveCount(26);
  await page.getByTestId("past-tabs-players").click();
  await page.waitForTimeout(400);
  await save(page, "stats");
  await page.context().close();
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch();
  try {
    await shotBoard(browser);
    await shotRespond(browser);
    await shotLandscape(browser);
    await shotPresets(browser);
    await shotHistory(browser);
  } finally {
    await browser.close();
    server?.kill("SIGTERM");
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
