// Setup at a real table: who's playing tonight, one line per player, the seat map, what a seat
// counts for, commanders played before, decks of a copied game type, and "same as last game".
// @req GAME-001 @req LAY-005 @req PROF-002 @req PROF-010 @req HIST-033 @req A11Y-002
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";
import { deckRow, gameRow, idbAll, idbPut, profileRow } from "./support/idb";
import { openSeat, seatAction } from "./support/setup";

const ATRAXA = "Atraxa, Praetors' Voice";
const KRENKO = "Krenko, Mob Boss";
const YURIKO = "Yuriko, the Tiger's Shadow";

interface GameView {
  id: string;
  preset: { id: string };
  seats: {
    name: string;
    color: string;
    commanders: string[];
    profileId?: string;
    deckId?: string;
  }[];
}

const game = (page: Page) =>
  page.evaluate(() => window.__tcg!.getState().session!.game as unknown as GameView);

async function onBoard(page: Page) {
  await expect(page).toHaveURL(/\/play(\?|$)/);
  await expect.poll(() => page.evaluate(() => !!window.__tcg?.getState().session)).toBe(true);
}

/** Three regulars: Dana (profile, plays Atraxa and Yuriko), Marcus (just a name), Josh (profile). */
async function seedTable(page: Page) {
  await page.goto("/");
  await idbPut(page, {
    profiles: [profileRow("p-dana", "Dana"), profileRow("p-josh", "Josh", { color: "#60a5fa" })],
    decks: [
      deckRow("d-atraxa", "p-dana", "Superfriends", [ATRAXA]),
      deckRow("d-goblins", "p-josh", "Goblins", [KRENKO]),
      deckRow("d-burn", "p-josh", "Burn", [], { presetId: "mtg.constructed" }),
    ],
    records: [
      gameRow(1, [
        { name: "Dana", profileId: "p-dana", commanders: [YURIKO] },
        { name: "Marcus", commanders: ["Edgar Markov"] },
      ]),
      gameRow(2, [
        { name: "Dana", profileId: "p-dana", commanders: [YURIKO] },
        { name: "Marcus", commanders: ["The Ur-Dragon"] },
      ]),
      gameRow(3, [
        { name: "Dana", profileId: "p-dana", deckId: "d-atraxa", commanders: [ATRAXA] },
        { name: "Marcus", commanders: ["The Ur-Dragon"] },
        { name: "Josh", profileId: "p-josh", deckId: "d-goblins", commanders: [KRENKO] },
      ]),
    ],
  });
}

async function openSeats(page: Page, url = "/setup") {
  await page.goto(url);
  await page.getByTestId("setup-tab-seats").click();
  await expect(page.getByTestId("setup-map")).toBeVisible();
}

test("a regular table starts in 6 taps: faces, their decks and commanders, a guest", async ({
  page,
}) => {
  await seedTable(page);
  await page.reload();
  let taps = 0;
  const tap = async (testId: string) => {
    taps++;
    await page.getByTestId(testId).click();
  };
  await tap("launcher-new");
  await tap("setup-tab-seats");
  // Most frequent first; name-only players are just names.
  const faces = page.getByTestId(/^setup-face-\d$/);
  await expect(faces).toHaveText([/Dana$/, /Marcus$/, /Josh$/]);
  await expectNoSeriousA11yViolations(page);
  await tap("setup-face-1");
  await tap("setup-face-0");
  await tap("setup-face-2");
  await expect(page.getByTestId("setup-face-1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("setup-seat-0-commander-0")).toHaveValue("The Ur-Dragon");
  await expect(page.getByTestId("setup-seat-1-linked")).toHaveText("Superfriends");
  await expectNoSeriousA11yViolations(page);
  await tap("setup-start-game");
  expect(taps).toBe(6);
  await onBoard(page);
  const { seats } = await game(page);
  expect(seats.map((s) => [s.name, s.profileId, s.deckId, s.commanders])).toEqual([
    ["Marcus", undefined, undefined, ["The Ur-Dragon"]],
    ["Dana", "p-dana", "d-atraxa", [ATRAXA]],
    ["Josh", "p-josh", "d-goblins", [KRENKO]],
    ["Player 4", undefined, undefined, []],
  ]);
});

test("tap a face again to let someone go; guests; “Just these 3”; a fifth player", async ({
  page,
}) => {
  await seedTable(page);
  await openSeats(page);
  const names = () =>
    page
      .getByTestId(/^setup-seat-\d-name$/)
      .evaluateAll((list) => list.map((x) => (x as HTMLInputElement).value));
  await page.getByTestId("setup-face-0").click();
  await page.getByTestId("setup-face-1").click();
  await page.getByTestId("setup-face-guest").click();
  expect(await names()).toEqual(["Dana", "Marcus", "Guest", ""]);
  await page.getByTestId("setup-face-0").click();
  expect(await names()).toEqual(["Marcus", "Guest", "", ""]);
  await page.getByTestId("setup-face-0").click();
  await page.getByTestId("setup-tonight-only").click();
  expect(await names()).toEqual(["Marcus", "Guest", "Dana"]);
  await expect(page.getByTestId("setup-tonight-only")).toHaveCount(0);
  await page.getByTestId("setup-face-2").click();
  expect(await names()).toEqual(["Marcus", "Guest", "Dana", "Josh"]);
  await page.getByTestId("setup-face-2").click();
  expect(await names()).toEqual(["Marcus", "Guest", "Dana"]);
});

test("four Commander players fit a 390×664 phone; the map goes to a seat's row", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "pixel7", "one phone is enough");
  await page.setViewportSize({ width: 390, height: 664 });
  for (const regulars of [false, true]) {
    if (regulars) await seedTable(page);
    await openSeats(page);
    const footer = (await page.getByTestId("setup-start-game").boundingBox())!;
    for (let i = 0; i < 4; i++) {
      const box = (await page.getByTestId(`setup-seat-${i}`).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
      for (const part of ["color", "name", "commander-0"]) {
        const target = await page.getByTestId(`setup-seat-${i}-${part}`).evaluate((el) => {
          const r = (el.closest("label") ?? el).getBoundingClientRect();
          return Math.min(r.width, r.height);
        });
        expect(target).toBeGreaterThanOrEqual(44);
      }
    }
    for (let i = 0; i < 4; i++) {
      const box = (await page.getByTestId(`setup-map-${i}`).boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }
  await page.getByTestId("setup-map-2").click();
  await expect(page.getByTestId("setup-seat-2-name")).toBeFocused();
  await page.keyboard.type("Cid");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("setup-seat-3-name")).toBeFocused();
  await expect(page.getByTestId("setup-map-2")).toHaveAttribute("aria-label", "Go to seat 3: Cid");
});

test("another name stops counting for the profile; the chip's × does too", async ({ page }) => {
  await seedTable(page);
  await openSeats(page);
  await page.getByTestId("setup-face-0").click();
  await page.getByTestId("setup-face-2").click();
  await openSeat(page, 0);
  await expect(page.getByTestId("setup-seat-0-unlink")).toHaveText("Dana's profile");
  await page.getByTestId("setup-seat-0-name").fill("dana ");
  await expect(page.getByTestId("setup-seat-0-unlink")).toBeVisible();
  await page.getByTestId("setup-seat-0-name").fill("Bob");
  await expect(page.getByTestId("setup-seat-0-unlink")).toHaveCount(0);
  await expect(page.getByTestId("setup-seat-0-linked")).toHaveCount(0);
  // A saved profile's name typed by hand can be linked in one tap (and unlinked again).
  await openSeat(page, 2);
  await page.getByTestId("setup-seat-2-name").fill("dana");
  await page.getByTestId("setup-seat-2-commander-0").fill(ATRAXA);
  await page.getByTestId("setup-seat-2-known").click();
  await expect(page.getByTestId("setup-seat-2-linked")).toHaveText("Superfriends");
  await openSeat(page, 1);
  await page.getByTestId("setup-seat-1-unlink").click();
  await expect(page.getByTestId("setup-seat-1-name")).toHaveValue("Josh");
  await expect(page.getByTestId("setup-seat-1-commander-0")).toHaveValue(KRENKO);
  await page.getByTestId("setup-start-game").click();
  await onBoard(page);
  const { seats } = await game(page);
  expect(seats.slice(0, 3).map((s) => [s.name, s.profileId, s.deckId, s.commanders])).toEqual([
    ["Bob", undefined, undefined, [ATRAXA]],
    ["Josh", undefined, undefined, [KRENKO]],
    ["Dana", "p-dana", "d-atraxa", [ATRAXA]],
  ]);
});

test("seats survive another game type and a smaller table", async ({ page }) => {
  await openSeats(page);
  for (const [i, name] of ["Ann", "Ben", "Cid", "Dee"].entries())
    await page.getByTestId(`setup-seat-${i}-name`).fill(name);
  await page.getByTestId("setup-seat-3-commander-0").fill("Toxrill");
  await page.getByTestId("setup-tab-preset").click();
  await page.getByTestId("preset-select-pokemon.standard").last().click();
  await page.getByTestId("setup-tab-seats").click();
  await expect(page.getByTestId(/^setup-seat-\d$/)).toHaveCount(2);
  await expect(page.getByTestId("setup-seat-0-commander-0")).toHaveCount(0);
  await page.getByTestId("setup-tab-preset").click();
  await page.getByTestId("preset-select-mtg.commander").last().click();
  await page.getByTestId("setup-tab-players").click();
  await page.getByTestId("setup-players-2").click();
  await page.getByTestId("setup-players-4").click();
  await page.getByTestId("setup-tab-seats").click();
  await expect(page.getByTestId("setup-seat-3-name")).toHaveValue("Dee");
  await expect(page.getByTestId("setup-seat-3-commander-0")).toHaveValue("Toxrill");
});

test("commanders played before: one tap, and Save as deck for a regular one", async ({ page }) => {
  await seedTable(page);
  await openSeats(page);
  await page.getByTestId("setup-face-0").click();
  await openSeat(page, 0);
  // Newest first, without the one that is already set.
  await expect(page.getByTestId("setup-seat-0-recent-0")).toHaveText(YURIKO);
  await expect(page.getByTestId("setup-seat-0-save-deck")).toHaveCount(0);
  await page.getByTestId("setup-seat-0-recent-0").click();
  await expect(page.getByTestId("setup-seat-0-commander-0")).toHaveValue(YURIKO);
  // Played twice without a deck.
  await page.getByTestId("setup-seat-0-save-deck").click();
  await expect(page.getByTestId("setup-seat-0-linked")).toHaveText(YURIKO);
  await expect(page.getByTestId("setup-seat-0-save-deck")).toHaveCount(0);
  const decks = await idbAll<{ name: string; profileId: string; presetId: string }>(page, "decks");
  expect(decks.find((d) => d.name === YURIKO)).toMatchObject({
    profileId: "p-dana",
    presetId: "mtg.commander",
  });
});

test("Save as deck isn't offered when the free plan has no room for it", async ({ page }) => {
  await seedTable(page);
  await openSeats(page, "/setup?pw=1");
  await page.waitForFunction(() => window.__tcgPay?.state().policy === "TIERED");
  await page.getByTestId("setup-face-0").click();
  await openSeat(page, 0);
  await page.getByTestId("setup-seat-0-recent-0").click();
  await expect(page.getByTestId("setup-seat-0-commander-0")).toHaveValue(YURIKO);
  await expect(page.getByTestId("setup-seat-0-save-deck")).toHaveCount(0);
  await expect(page.getByTestId("paywall")).toHaveCount(0);
});

test("no profiles yet: create one from the seat", async ({ page }) => {
  await openSeats(page);
  await expect(page.getByTestId("setup-tonight")).toHaveCount(0);
  await page.getByTestId("setup-seat-1-name").fill("Priya");
  await page.getByTestId("setup-seat-1-commander-0").fill("Tymna");
  await page.getByTestId("setup-seat-1-partner").click();
  await page.getByTestId("setup-seat-1-commander-1").fill("Thrasios");
  await page.getByTestId("setup-seat-1-load").click();
  await expect(page.getByTestId("profile-picker-empty")).toBeVisible();
  await expect(page.getByTestId("profile-new-name")).toHaveValue("Priya");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("profile-new-create").click();
  await expect(page.getByTestId("setup-seat-1-unlink")).toHaveText("Priya's profile");
  await expect(page.getByTestId("setup-seat-1-linked")).toHaveText("Tymna");
  const [deck] = await idbAll<{ commanders: string[] }>(page, "decks");
  expect(deck!.commanders).toEqual(["Tymna", "Thrasios"]);
  // She is somebody to tap now.
  await expect(page.getByTestId("setup-face-0")).toHaveAttribute("aria-pressed", "true");
});

test("a house-rules copy of Commander lists Commander decks first, the rest under Other decks", async ({
  page,
}) => {
  await seedTable(page);
  await page.goto("/builder");
  await page.getByTestId("builder-duplicate-open").click();
  await page.getByTestId("builder-dup-mtg.commander").click();
  await expect(page).toHaveURL(/\/builder\/edit\?id=custom/);
  const id = new URL(page.url()).searchParams.get("id");
  await page.goto("/setup");
  await page.getByTestId(`preset-select-${id}`).last().click();
  await page.getByTestId("setup-tab-seats").click();
  await openSeat(page, 0);
  await page.getByTestId("setup-seat-0-load").click();
  await page.getByTestId("profile-picker").getByRole("button", { name: "Josh" }).click();
  await expect(page.getByTestId("deck-option-0")).toContainText("Goblins");
  await expect(page.getByTestId("deck-other-0")).toContainText("Burn");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("deck-option-0").click();
  await page.getByTestId("setup-start-game").click();
  await onBoard(page);
  expect((await game(page)).seats[0]).toMatchObject({ profileId: "p-josh", deckId: "d-goblins" });
});

// @req GAME-001
test("same as last game: what was changed on the board counts, and seats keep their order", async ({
  page,
}) => {
  await page.goto("/setup");
  await page.getByTestId("setup-start-game").click();
  await onBoard(page);
  await page.evaluate(() => {
    const d = window.__tcg!.dispatch;
    d({ type: "SEAT_RENAME", seatId: "s1", name: "Ann" });
    d({ type: "SEAT_RENAME", seatId: "s2", name: "Ben" });
    d({ type: "SEAT_SET_COMMANDERS", seatId: "s2", commanders: ["Krenko"] });
    d({ type: "SEAT_SET_COLOR", seatId: "s2", color: "#2dd4bf" });
    d({ type: "SEAT_REORDER", order: ["s2", "s1", "s3", "s4"] });
  });
  const first = (await game(page)).id;
  await page.waitForTimeout(400); // autosave
  await page.goto("/");
  await expect(page.getByTestId("launcher-quick")).toContainText("Commander · Ben, Ann +2");
  // The pencil opens it at the seats instead: same people, another deck.
  await page.getByTestId("launcher-quick-edit").click();
  await expect(page.getByTestId("setup-seat-0-name")).toHaveValue("Ben");
  await expect(page.getByTestId("setup-seat-0-commander-0")).toHaveValue("Krenko");
  await expect(page.getByTestId("setup-seat-2-name")).toHaveValue("");
  await page.goBack();
  await page.getByTestId("launcher-quick").click();
  const none = page.getByTestId("who-won-none");
  if (await none.isVisible().catch(() => false)) await none.click();
  await onBoard(page);
  await expect.poll(async () => (await game(page)).id).not.toBe(first);
  const { seats } = await game(page);
  expect(seats.map((s) => s.name)).toEqual(["Ben", "Ann", "Player 3", "Player 4"]);
  expect(seats[0]).toMatchObject({ commanders: ["Krenko"], color: "#2dd4bf" });
});

test("a seat's sheet: colour, move, remove", async ({ page }) => {
  await openSeats(page);
  for (const [i, name] of ["Ann", "Ben", "Cid", "Dee"].entries())
    await page.getByTestId(`setup-seat-${i}-name`).fill(name);
  await page.getByTestId("setup-seat-1-color").click();
  await expect(page.getByTestId("setup-seat-sheet")).toContainText("Seat 2: Ben");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("setup-seat-palette-6").click();
  // The sheet stays with Ben while he moves.
  await page.getByTestId("setup-seat-sheet-up").click();
  await expect(page.getByTestId("setup-seat-sheet")).toContainText("Seat 1: Ben");
  await page.getByTestId("setup-seat-sheet-close").click();
  await seatAction(page, 3, "remove");
  await expect(page.getByTestId(/^setup-seat-\d$/)).toHaveCount(3);
  await page.getByTestId("setup-start-game").click();
  await onBoard(page);
  const { seats } = await game(page);
  expect(seats.map((s) => s.name)).toEqual(["Ben", "Ann", "Cid"]);
  expect(seats[0]!.color).toBe("#f87171");
});
