/**
 * Screenshots for the marketing site (site/img/), taken from the app's test build so they show
 * the real app with deterministic data (test hooks: src/state/testHooks.ts, /dev/history).
 *
 *   npm run build:test            once (out-test/)
 *   npm run site:shots            starts the Hosting emulator on SHOTS_PORT (default 3322) unless a
 *                                 server already answers there, takes the shots, stops it again
 *   SHOTS=counters,respond npm run site:shots     only the named shots
 *
 * Each section of the page has its own picture of its own feature:
 *   board      hero: a four-player Commander game mid-turn (seat backgrounds, clocks running)
 *   counters   Life and counters: Dee's seat menu, Commander damage tab (partners split), over a
 *              board whose mini-grids are filled in
 *   respond    The clock: a duel mid-response (Ben responding, Ana's clock waiting)
 *   blockers   The clock (small): the declare-blockers countdown on every tile
 *   stats      Profiles and stats: one player's page from the 26 stats fixtures (win rate by
 *              turn position, game type and deck; head-to-head)
 *   presets    Presets: the launcher with two saved presets
 *   og.png     the Open Graph card (a landscape board on the brand background, 1200×630)
 *
 * Writes WebP files (phone portrait 360×740, at 2× and 1× density). The page references them by
 * name with fixed width/height, so keep the sizes when changing a shot.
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
/** The stats fixtures' cast (src/lib/stats/fixtures.ts), so every picture shows the same pod. */
const POD = ["Ana", "Ben", "Cy", "Dee"];
const PORTRAIT = { width: 360, height: 740 };
const LANDSCAPE = { width: 740, height: 360 };
const SCALE = 2;
const CLOCK = "t.mode=bankDelay&t.bankMs=1500000&t.delayMs=5000";
/** The app's built-in seat backgrounds (src/features/backgrounds/gradients.ts). */
const ART = ["dusk", "ocean", "ember", "forest"];
/** Ben plays partners: his commander damage is counted per partner. */
const COMMANDERS: string[][] = [
  ["Toxrill, the Corrosion"],
  ["Rowan", "Will"],
  ["Kaalia of the Vast"],
  ["Atraxa, Praetors' Voice"],
];

type Action = Record<string, unknown>;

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
async function save(
  page: Page,
  name: string,
  clip?: { x: number; y: number; width: number; height: number },
  quality = 72,
): Promise<Buffer> {
  const png = await page.screenshot({ animations: "disabled", caret: "hide", clip });
  const { width = 0 } = await sharp(png).metadata();
  await sharp(png)
    .webp({ quality, effort: 6 })
    .toFile(join(OUT, `${name}.webp`));
  await sharp(png)
    .resize({ width: Math.round(width / SCALE) })
    .webp({ quality: quality + 6, effort: 6 })
    .toFile(join(OUT, `${name}-1x.webp`));
  console.log(`site/img/${name}.webp, site/img/${name}-1x.webp`);
  return png;
}

async function menuTap(page: Page, id: string): Promise<void> {
  if ((await page.getByTestId("center-menu").count()) > 0) {
    await page.getByTestId("center-menu").click();
    await expect(page.getByTestId("center-menu-panel")).toBeVisible();
  }
  await page.getByTestId(id).click();
}

async function dispatchAll(page: Page, actions: Action[]): Promise<void> {
  // No helper functions inside evaluate: tsx would wrap them in a `__name` call the page lacks.
  await page.evaluate((list) => {
    for (const a of list) window.__tcg!.dispatch(a as never);
  }, actions);
}

interface BoardOptions {
  players?: number;
  /** extra /play query, e.g. `&layout=topBottom` */
  extra?: string;
  /** seat backgrounds and commanders (the hero's look) */
  dressed?: boolean;
  /** life lost, poison, commander damage and a monarch: a game a few turns in */
  damage?: boolean;
  /** start the clocks and let 83 s pass */
  run?: boolean;
  /** seat index that takes the first turn (default: the seeded random pick) */
  first?: number;
}

/** A Commander game on /play with a fake clock; returns the seat ids. */
async function board(page: Page, opts: BoardOptions = {}): Promise<string[]> {
  const { players = 4, extra = "", dressed = true, damage = true, run = true, first } = opts;
  await page.clock.install({ time: T0 });
  const names = POD.slice(0, players).join(",");
  await page.goto(
    `/play?quick=mtg.commander&players=${players}&seed=7&names=${names}&s.hideSystemBars=0&${CLOCK}${extra}`,
  );
  await expect(page.getByTestId("seat-0")).toBeVisible();
  await page.clock.pauseAt(T0 + 5_000);
  const ids = await page.evaluate(() =>
    window.__tcg!.getState().session!.game.seats.map((s) => s.id),
  );
  const actions: Action[] = [];
  if (dressed) {
    ids.forEach((seatId, i) => {
      actions.push({ type: "SEAT_SET_COMMANDERS", seatId, commanders: COMMANDERS[i] });
      actions.push({ type: "SEAT_SET_ART", seatId, art: { kind: "gradient", value: ART[i] } });
    });
  }
  if (first !== undefined) actions.push({ type: "SET_FIRST_PLAYER", seatId: ids[first] });
  if (damage && players === 2) {
    actions.push(
      { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ids[0], delta: -6 },
      { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ids[1], delta: -13 },
    );
  }
  if (damage && players === 4) {
    const life = (i: number, delta: number) => ({
      type: "COUNTER_ADD",
      counterId: "mtg.life",
      seatId: ids[i],
      delta,
    });
    const cmd = (target: number, source: number, delta: number, sourceIndex = 0) => ({
      type: "CMD_DAMAGE_ADD",
      targetSeatId: ids[target],
      sourceSeatId: ids[source],
      sourceIndex,
      delta,
    });
    actions.push(
      life(0, -6),
      life(1, -8),
      life(2, -3),
      life(3, -3),
      cmd(3, 0, 5),
      cmd(3, 1, 7, 0),
      cmd(3, 1, 4, 1),
      cmd(3, 2, 3),
      cmd(0, 1, 3, 1),
      cmd(1, 0, 8),
      cmd(2, 3, 4),
      { type: "COUNTER_ADD", counterId: "mtg.poison", seatId: ids[3], delta: 4 },
      { type: "COUNTER_ADD", counterId: "mtg.poison", seatId: ids[1], delta: 2 },
      { type: "TOKEN_GIVE", counterId: "mtg.monarch", seatId: ids[2] },
    );
  }
  await dispatchAll(page, actions);
  if (run) {
    await menuTap(page, "timer-start");
    await page.clock.runFor(83_000);
  }
  return ids;
}

const activeIndex = (page: Page) =>
  page.evaluate(() => {
    const g = window.__tcg!.getState().session!.game;
    return g.seats.findIndex((s) => s.id === g.turn.activeSeat);
  });

/** Hero: the whole table, clocks running. */
async function shotBoard(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await board(page);
  await save(page, "board");
  await page.context().close();
}

/** Life and counters: Dee's seat menu on the Commander damage tab, partners split in two. */
async function shotCounters(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await board(page, { extra: "&layout=topBottom", first: 0, run: false });
  const dee = 3;
  // A tile hint can sit over the grid while the clock runs: send the tap to the grid itself.
  await page.getByTestId(`seat-${dee}-cmdgrid`).dispatchEvent("click");
  await expect(page.getByTestId("seat-menu")).toBeVisible();
  const tab = page.getByTestId("seat-menu-tab-commander");
  if ((await tab.count()) > 0) await tab.click();
  await expect(page.getByTestId("seat-menu-panel-commander")).toBeVisible();
  // The tab strip scrolls on a phone: start it at Counters so no tab is cut in half.
  await page.evaluate(() => {
    const strip = document.querySelector<HTMLElement>('[data-testid="seat-menu-tab"]');
    const counters = document.querySelector<HTMLElement>('[data-testid="seat-menu-tab-counters"]');
    if (strip && counters) strip.scrollLeft = counters.offsetLeft - strip.offsetLeft;
  });
  await page.waitForTimeout(400);
  await save(page, "counters");
  await page.context().close();
}

/** The clock: a duel mid-response. Ben responds on Ana's turn; Ana's clock waits. */
async function shotRespond(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await board(page, { players: 2, first: 0 });
  const active = await activeIndex(page);
  if (active !== 0) throw new Error("Ana should take the first turn");
  const responder = 1;
  await page.getByTestId(`seat-${responder}-respond`).click();
  await page.clock.runFor(12_000);
  await expect(page.getByTestId(`seat-${active}-banner`)).toBeVisible();
  await save(page, "respond");
  await page.context().close();
}

/** The clock (small): Ana attacks; Ben gets the declare-blockers countdown on his half. */
async function shotBlockers(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await board(page, { players: 2, first: 0 });
  await page.getByTestId("seat-0-attack").click();
  await page.clock.runFor(9_000);
  await expect(page.getByTestId("seat-1-blockers")).toBeVisible();
  // Ben's half of the duel (the bottom tile, facing the camera), 360×370, without the centre
  // menu button that straddles the seam.
  await page.getByTestId("center-menu").evaluate((el) => (el.style.visibility = "hidden"));
  await save(page, "blockers", { x: 0, y: 370, width: 360, height: 370 });
  await page.context().close();
}

/** Open Graph / Twitter card: the landscape board on the brand background, 1200×630. */
async function shotOg(browser: Browser): Promise<void> {
  const page = await newPage(browser, LANDSCAPE);
  await board(page);
  const png = await page.screenshot({ animations: "disabled" });
  const shot = await sharp(png).resize({ width: 1104, height: 537, fit: "cover" }).toBuffer();
  await sharp({
    create: { width: 1200, height: 630, channels: 3, background: "#0b0d12" },
  })
    .composite([{ input: shot, left: 48, top: 46 }])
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
      setup("s-friday", "Friday Commander", 0, POD),
      setup("s-duel", "Lunch duel", 1, POD.slice(0, 2)),
    ],
  );
  await page.reload();
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect(page.getByText("Friday Commander").first()).toBeVisible();
  await page.waitForTimeout(400);
  // The test build says "Everything is free right now" on its Pro card; the live app doesn't.
  await page.getByTestId("launcher-pro-dismiss").click();
  await expect(page.getByTestId("launcher-pro-card")).toHaveCount(0);
  await save(page, "presets");
  await page.context().close();
}

/** Past games with the 26 stats fixtures: Ben's player page (by seat, game type and deck). */
async function shotStats(browser: Browser): Promise<void> {
  const page = await newPage(browser);
  await page.goto("/dev/history?fixtures=1");
  await expect(page.getByTestId("harness-ready")).toHaveText("ready");
  await page.goto("/history");
  await page.getByTestId("history-segment-past").click();
  await expect(page.getByTestId("game-card")).toHaveCount(26);
  await page.getByTestId("past-tabs-players").click();
  await page.getByTestId("player-open").filter({ hasText: "Ben" }).click();
  await expect(page.getByText("Head-to-head")).toBeVisible();
  // Start at the player card so the per-deck rows and head-to-head fit in the frame.
  await page.getByText("Back to list").evaluate((el) => {
    const bar = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    window.scrollTo(0, el.getBoundingClientRect().bottom + window.scrollY - bar + 4);
  });
  await page.waitForTimeout(400);
  await save(page, "stats");
  await page.context().close();
}

const SHOTS: Record<string, (b: Browser) => Promise<void>> = {
  board: shotBoard,
  counters: shotCounters,
  respond: shotRespond,
  blockers: shotBlockers,
  og: shotOg,
  presets: shotPresets,
  stats: shotStats,
};

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const only = process.env.SHOTS?.split(",").filter(Boolean) ?? Object.keys(SHOTS);
  const server = await startServer();
  const browser = await chromium.launch();
  try {
    for (const name of only) {
      const shot = SHOTS[name];
      if (!shot) throw new Error(`unknown shot ${name}: ${Object.keys(SHOTS).join(", ")}`);
      await shot(browser);
    }
  } finally {
    await browser.close();
    server?.kill("SIGTERM");
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
