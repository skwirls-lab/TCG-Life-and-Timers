// @req GAME-014 @req GAME-015 @req LIFE-005 @req HIST-003 @req A11Y-002 @req PWA-005
/** The end-of-game screen on the board: correct the result, name people, undo, go on. */
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";
import { dispatch, seatIds } from "./support/records";

const BASE = "/play?quick=mtg.commander&players=3&seed=7&names=Conner,Josh&s.hideSystemBars=0";

const game = (page: Page) =>
  page.evaluate(() => {
    const g = window.__tcg!.getState().session!.game;
    return {
      status: g.status,
      winners: g.result?.winners ?? [],
      draw: g.result?.draw === true,
      names: g.seats.map((s) => s.name),
      commanders: g.seats.map((s) => s.commanders),
    };
  });

/** Conner and "Player 3" fall: Josh wins. */
async function joshWins(page: Page): Promise<string[]> {
  await page.goto(BASE);
  await expect(page.getByTestId("seat-0-value")).toHaveText("40");
  const ids = await seatIds(page);
  await dispatch(
    page,
    { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ids[1], delta: -7 },
    { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ids[0], delta: -40 },
    { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ids[2], delta: -40 },
  );
  await expect(page.getByTestId("game-over-winner")).toHaveText("Josh wins!");
  return ids;
}

test("Undo puts the game back as it was before the last blow", async ({ page }) => {
  const ids = await joshWins(page);
  // Corrections in between don't get in the way.
  await page.getByTestId(`game-over-player-${ids[0]}`).click();
  await expect(page.getByTestId("game-over-winner")).toHaveText("Conner wins!");
  await page.getByTestId("game-over-undo").click();
  await expect(page.getByTestId("game-over")).toHaveCount(0);
  expect((await game(page)).status).not.toBe("ended");
  await expect(page.getByTestId("seat-2-value")).toHaveText("40");
  await expect(page.getByTestId("seat-1-value")).toHaveText("33");
  // The last player falls again: the screen is back.
  await dispatch(page, { type: "CONCEDE", seatId: ids[2]! });
  await expect(page.getByTestId("game-over-winner")).toHaveText("Josh wins!");
});

test("a held − that ends the game is one tap away from being undone (LIFE-004)", async ({
  page,
}) => {
  await page.goto(
    "/play?quick=mtg.commander&players=2&seed=7&names=Ann,Bob&s.hideSystemBars=0&start=2",
  );
  await expect(page.getByTestId("seat-0-value")).toHaveText("2");
  await page.getByTestId("seat-0-minus").click();
  await page.getByTestId("seat-0-minus").click();
  await expect(page.getByTestId("game-over")).toBeVisible();
  await page.getByTestId("game-over-undo").click();
  await expect(page.getByTestId("game-over")).toHaveCount(0);
  await expect(page.getByTestId("seat-0-eliminated")).toHaveCount(0);
});

test("the winner is preselected; a tap corrects it, Draw too, and history follows", async ({
  page,
}) => {
  const ids = await joshWins(page);
  await expect(page.getByTestId(`game-over-player-${ids[1]}`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("game-over-draw").click();
  await expect(page.getByTestId("game-over-winner")).toHaveText("It's a draw");
  expect(await game(page)).toMatchObject({ winners: [], draw: true });
  await page.getByTestId(`game-over-player-${ids[0]}`).click();
  await expect(page.getByTestId("game-over-winner")).toHaveText("Conner wins!");
  expect((await game(page)).winners).toEqual([ids[0]]);
});

test("a missing name and commander are filled in on the spot", async ({ page }) => {
  const ids = await joshWins(page);
  const edit = page.getByTestId(`game-over-edit-${ids[2]}`);
  await expect(edit).toContainText("Add name");
  await edit.click();
  await page.getByTestId("game-over-name").fill("Dana");
  await page.getByTestId("game-over-commander").fill("Krenko, Mob Boss");
  await page.getByTestId("game-over-fix-done").click();
  const g = await game(page);
  expect(g.names[2]).toBe("Dana");
  expect(g.commanders[2]).toEqual(["Krenko, Mob Boss"]);
  await expect(page.getByTestId("game-over-players")).toContainText("Dana");
  await expect(edit).not.toHaveText(/Add/);
  // Not an edit of the result, and Rematch keeps the names.
  await expect(page.getByTestId("game-over-winner")).toHaveText("Josh wins!");
  await page.getByTestId("game-over-rematch").click();
  await expect(page.getByTestId("seat-2-name")).toHaveText("Dana");
  await expect(page.getByTestId("seat-2-value")).toHaveText("40");
});

test("the keyboard moves in, stays in, and comes back; no serious axe violations", async ({
  page,
}) => {
  await joshWins(page);
  const dialog = page.getByRole("dialog", { name: "Josh wins!" });
  await expect(dialog).toBeFocused();
  for (let k = 0; k < 20; k++) {
    await page.keyboard.press(k % 7 === 6 ? "Shift+Tab" : "Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("game-over-close").click();
  await expect(page.getByTestId("game-over")).toHaveCount(0);
  await expect(page.getByTestId("seat-1-out")).toHaveText("Winner");
});

test("the confetti ends by itself", async ({ page }) => {
  await joshWins(page);
  const times = await page
    .getByTestId("seat-1-winner")
    .locator(".board-confetti")
    .evaluateAll((els) =>
      els.map((e) => {
        const a = e.getAnimations()[0]!.effect!.getComputedTiming();
        return Number(a.endTime);
      }),
    );
  expect(times.length).toBeGreaterThan(5);
  expect(Math.max(...times)).toBeLessThanOrEqual(4_500);
});
