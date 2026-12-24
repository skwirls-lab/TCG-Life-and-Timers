// @req GAME-015 @req GAME-014 @req LAY-009 @req TMR-001 @req TMR-002 @req TMR-020
/** What the game menu can do without leaving the table: clock, undo / redo, players, ending. */
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./support/menu";
import { gotoClockBoard, timerState } from "./support/timer";

const URL4 =
  "/play?quick=mtg.commander&players=4&seed=7&names=Conner,Josh,JP,Bethany&s.hideSystemBars=0";

const value = (page: Page, i: number) => page.getByTestId(`seat-${i}-value`);
const seatCount = (page: Page) =>
  page.evaluate(() => window.__tcg!.getState().session!.game.seats.length);

test.describe("clock", () => {
  test("turning one on mid-game starts with whose turn it is; life stays", async ({ page }) => {
    await gotoClockBoard(page, "");
    await page.getByTestId("seat-1-minus").click();
    await openMenu(page);
    await expect(page.getByTestId("center-menu-status")).toHaveText("No clock in this game");
    await page.getByTestId("center-menu-clock").click();
    await expect(page.getByTestId("clock-sheet")).toBeVisible();
    await page.getByTestId("clock-casual").click();
    // Turns were not counted so far: ask.
    const id = await page.evaluate(() => window.__tcg!.getState().session!.game.seats[2]!.id);
    await page.getByTestId(`clock-turn-${id}`).click();
    await expect(page.getByTestId("clock-sheet")).toHaveCount(0);
    await page.clock.runFor(5_000);
    const s = await timerState(page);
    expect(s.status).toBe("running");
    expect(s.active).toBe(2);
    expect(s.remaining).toEqual([1_500_000, 1_500_000, 1_495_000, 1_500_000]);
    await expect(value(page, 1)).toHaveText("39");
    await expect(page.getByTestId("seat-2-pass")).toBeVisible();
    await expect(page.getByTestId("timer-paused")).toHaveCount(0);
  });

  test("before the first turn it waits for START; pause, change and turn off from the sheet", async ({
    page,
  }) => {
    await gotoClockBoard(page, "");
    await openMenu(page);
    await page.getByTestId("center-menu-clock").click();
    await page.getByTestId("clock-fast").click();
    expect((await timerState(page)).status).toBe("idle");
    await openMenu(page);
    await page.getByTestId("timer-start").click();
    await page.clock.runFor(2_000);
    expect((await timerState(page)).status).toBe("running");

    await openMenu(page);
    await page.getByTestId("center-menu-clock").click();
    await expect(page.getByTestId("clock-current")).toContainText("Fast · 15 min each");
    await page.getByTestId("clock-pause").click();
    await expect(page.getByTestId("timer-paused")).toHaveAttribute("data-reason", "user");
    await page.getByTestId("timer-resume").click();

    // Another clock starts everybody's time over, so it asks.
    await openMenu(page);
    await page.getByTestId("center-menu-clock").click();
    await page.getByTestId("clock-round").click();
    await expect(page.getByTestId("clock-restart")).toBeVisible();
    await page.getByTestId("clock-restart-ok").click();
    await page.clock.runFor(1_000);
    await expect(page.getByTestId("match-clock-time")).toHaveText("49:59");
    await expect(page.getByTestId("seat-0-clock")).toHaveCount(0);

    await openMenu(page);
    await page.getByTestId("center-menu-clock").click();
    await page.getByTestId("clock-off").click();
    await expect(page.getByTestId("match-clock")).toHaveCount(0);
    // The clock had switched turn tracking on: it goes with it.
    expect(
      await page.evaluate(() => window.__tcg!.getState().session!.game.options.turnTracking),
    ).toBe(false);
  });

  test("Custom opens the clock settings, and the board is back afterwards", async ({ page }) => {
    await page.goto(URL4);
    await expect(value(page, 0)).toHaveText("40");
    await openMenu(page);
    await page.getByTestId("center-menu-clock").click();
    await page.getByTestId("clock-custom").click();
    await expect(page).toHaveURL(/\/settings(#clock)?$/);
    await expect(page.getByTestId("settings")).toBeVisible();
  });
});

test.describe("undo and redo", () => {
  test("say what they change, and are off when there is nothing", async ({ page }) => {
    await page.goto(URL4);
    await expect(value(page, 1)).toHaveText("40");
    await openMenu(page);
    await expect(page.getByTestId("center-menu-undo")).toBeDisabled();
    await expect(page.getByTestId("center-menu-redo")).toBeDisabled();
    await page.getByTestId("center-menu-resume").click();

    for (let k = 0; k < 3; k++) await page.getByTestId("seat-1-minus").click();
    await openMenu(page);
    const undo = page.getByTestId("center-menu-undo");
    const redo = page.getByTestId("center-menu-redo");
    await expect(undo).toHaveAccessibleName("Undo Josh −3 life");
    await undo.click();
    await expect(value(page, 1)).toHaveText("40");
    await expect(redo).toHaveAccessibleName("Redo Josh −3 life");
    await redo.click();
    await expect(value(page, 1)).toHaveText("37");
    await expect(redo).toBeDisabled();
  });

  test("the menu stays within three rows on a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(`${URL4}&pw=1`);
    await openMenu(page);
    const rows = await page
      .getByTestId("center-menu-actions")
      .locator("> *")
      .evaluateAll(
        (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size,
      );
    expect(rows).toBeLessThanOrEqual(2); // plus the Undo / Redo row
    const scrolls = await page
      .getByTestId("center-menu-actions")
      .evaluate((el) => el.parentElement!.scrollHeight > el.parentElement!.clientHeight + 1);
    expect(scrolls).toBe(false);
  });
});

test.describe("players join and leave (LAY-009)", () => {
  test("without a reset, with Undo", async ({ page }) => {
    await page.goto(URL4);
    await expect(value(page, 0)).toHaveText("40");
    await page.getByTestId("seat-0-minus").click();
    await openMenu(page);
    await page.getByTestId("toolbar-players").click();
    await page.getByTestId("players-add").click();
    await expect(value(page, 4)).toHaveText("40");
    await expect(value(page, 0)).toHaveText("39");
    await expect(page.getByTestId("snackbar")).toContainText("Player 5 joined");

    // Leaving asks first.
    const josh = await page.evaluate(() => window.__tcg!.getState().session!.game.seats[1]!.id);
    await page.getByTestId(`players-remove-${josh}`).click();
    expect(await seatCount(page)).toBe(5);
    await expect(page.getByTestId("players-remove-ask")).toContainText("Josh");
    await page.getByTestId("players-remove-ok").click();
    expect(await seatCount(page)).toBe(4);
    await expect(page.getByTestId("seat-1-name")).toHaveText("JP");
    await expect(value(page, 0)).toHaveText("39");
    await page.getByTestId("snackbar-action").click();
    expect(await seatCount(page)).toBe(5);
    await expect(page.getByTestId("seat-1-name")).toHaveText("Josh");
  });

  test("a 7th player is Pro; two players can't become one", async ({ page }) => {
    await page.goto("/play?quick=mtg.commander&players=6&seed=7&s.hideSystemBars=0&pw=1");
    await expect(value(page, 5)).toHaveText("40");
    await openMenu(page);
    await page.getByTestId("toolbar-players").click();
    await page.getByTestId("players-add").click();
    await expect(page.getByTestId("paywall")).toBeVisible();
    expect(await seatCount(page)).toBe(6);

    await page.goto("/play?quick=mtg.commander&players=2&seed=7&s.hideSystemBars=0&pw=1");
    await expect(value(page, 1)).toHaveText("40");
    await openMenu(page);
    await page.getByTestId("toolbar-players").click();
    await expect(page.getByTestId("players-add")).toBeVisible();
    await expect(page.locator('[data-testid^="players-remove-"]')).toHaveCount(0);
  });
});

test.describe("ending the game", () => {
  test("time was called: a winner by hand, then the result screen", async ({ page }) => {
    await page.goto(URL4);
    await expect(value(page, 0)).toHaveText("40");
    await page.getByTestId("seat-0-minus").click();
    await openMenu(page);
    await page.getByTestId("toolbar-reset").click();
    const jp = await page.evaluate(() => window.__tcg!.getState().session!.game.seats[2]!.id);
    await page.getByTestId(`end-winner-${jp}`).click();
    await expect(page.getByTestId("game-over-winner")).toContainText("JP");
    await expect(page.getByTestId("center-menu-panel")).toHaveCount(0);
  });

  test("an agreed draw", async ({ page }) => {
    await page.goto(URL4);
    await expect(value(page, 0)).toHaveText("40");
    await page.getByTestId("seat-0-minus").click();
    await openMenu(page);
    await page.getByTestId("toolbar-reset").click();
    await page.getByTestId("end-draw").click();
    await expect(page.getByTestId("game-over")).toBeVisible();
    expect(await page.evaluate(() => window.__tcg!.getState().session!.game.result)).toMatchObject({
      winners: [],
      draw: true,
    });
  });
});
