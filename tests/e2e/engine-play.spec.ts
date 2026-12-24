// Table corrections and tabs in the real app: what Undo undoes, a turn that comes back, a reload in
// the middle of a tap, and a second tab that only looks.
// @req GAME-015 @req CTR-004 @req REL-001
import { expect, test, type Page } from "@playwright/test";
import { gotoClockBoard, timerState } from "./support/timer";

type Action = Parameters<NonNullable<Window["__tcg"]>["dispatch"]>[0];

const life = (page: Page, seat: number, delta: number) =>
  page.evaluate(
    ([i, d]) => {
      const g = window.__tcg!.getState().session!.game;
      window.__tcg!.dispatch({
        type: "COUNTER_ADD",
        counterId: "mtg.life",
        seatId: g.seats[i]!.id,
        delta: d,
      });
    },
    [seat, delta] as const,
  );
const dispatch = (page: Page, a: Action) => page.evaluate((x) => window.__tcg!.dispatch(x), a);
const value = (page: Page, seat: number) => page.getByTestId(`seat-${seat}-value`);
const snack = (page: Page, text: string) => page.getByTestId("snackbar").filter({ hasText: text });

test("'eliminated · Undo' takes back the elimination, not somebody else's later tap", async ({
  page,
}) => {
  await gotoClockBoard(page, "t.mode=off");
  await life(page, 1, -40);
  const undo = snack(page, "Josh eliminated");
  await expect(undo).toBeVisible();
  await page.getByTestId("seat-2-minus").click();
  await expect(value(page, 2)).toHaveText("39");
  await undo.getByTestId("snackbar-action").click();
  await expect(value(page, 1)).toHaveText("40");
  await expect(value(page, 2)).toHaveText("39");
  expect((await timerState(page)).eliminated).toEqual([false, false, false, false]);
});

test("conceding from the seat menu shows one Undo, for the concession", async ({ page }) => {
  await gotoClockBoard(page, "t.mode=off");
  await page.getByTestId("seat-1-name").click();
  await page.getByTestId("seat-concede").click();
  await expect(page.getByTestId("snackbar")).toHaveCount(1);
  await life(page, 3, -2);
  await snack(page, "Josh conceded").getByTestId("snackbar-action").click();
  expect((await timerState(page)).eliminated).toEqual([false, false, false, false]);
  await expect(value(page, 3)).toHaveText("38");
});

test("touching 0 on your own turn and correcting it keeps the turn and the clock", async ({
  page,
}) => {
  await gotoClockBoard(page, "t.mode=bank&t.bankMs=600000");
  await dispatch(page, { type: "START_GAME" });
  const a = (await timerState(page)).active;
  await page.clock.runFor(10_000);
  await life(page, a, -40);
  const next = (await timerState(page)).active;
  expect(next).not.toBe(a);
  await page.clock.runFor(3_000);
  await life(page, a, 5);
  const s = await timerState(page);
  expect(s.active).toBe(a);
  expect(s.remaining[a]).toBe(587_000);
  expect(s.remaining[next]).toBe(600_000);
});

// @req TMR-021 @req TMR-044
test("a reload right after a tap keeps the tap and comes back paused, the time away uncharged", async ({
  page,
}) => {
  await gotoClockBoard(page, "t.mode=bank&t.bankMs=600000");
  await dispatch(page, { type: "START_GAME" });
  const a = (await timerState(page)).active;
  await page.clock.runFor(20_000);
  await page.getByTestId("seat-2-minus").click();
  // Straight away: no time for the debounced save.
  await page.goto("/play");
  await expect(value(page, 2)).toHaveText("39");
  await expect(page.getByTestId("timer-paused")).toHaveAttribute("data-reason", "background");
  const before = (await timerState(page)).remaining[a]!;
  expect(before).toBe(580_000);
  await page.clock.runFor(60_000);
  await page.getByTestId("timer-resume").click();
  expect((await timerState(page)).remaining[a]).toBe(before);
});

test("the launcher and settings in a second tab leave the board alone", async ({
  page,
  context,
}) => {
  // Real time here: the debounced save has to run.
  await page.goto("/play?quick=mtg.commander&players=4&seed=7&s.hideSystemBars=0");
  const stale = (p: Page) => p.getByTestId("stale-tab-notice");
  await page.getByTestId("seat-0-minus").click();
  await expect(value(page, 0)).toHaveText("39");
  const other = await context.newPage();
  await expect
    .poll(async () => {
      await other.goto("/");
      return other.getByTestId("launcher-resume").isVisible();
    })
    .toBe(true);
  await other.goto("/settings");
  await expect(other.getByTestId("setting-autoKO-control").first()).toBeVisible();
  await page.getByTestId("seat-0-minus").click();
  await expect(value(page, 0)).toHaveText("38");
  await expect(stale(page)).toHaveCount(0);
  await page.waitForTimeout(600); // past the save's debounce

  // The board in the other tab claims the game…
  await other.goto("/play");
  await expect(value(other, 0)).toHaveText("38");
  await expect(stale(page)).toBeVisible();
  // …and "Use here" keeps the copy that changed last: this one.
  await page.getByTestId("seat-0-minus").click();
  await page.getByTestId("stale-tab-use-here").click();
  await expect(stale(page)).toHaveCount(0);
  await expect(value(page, 0)).toHaveText("37");
  await expect(stale(other)).toBeVisible();
  await other.getByTestId("stale-tab-use-here").click();
  await expect(value(other, 0)).toHaveText("37");
});

// @req GAME-014
test("both players at 0 is a draw", async ({ page }) => {
  await page.goto("/play?quick=mtg.constructed&players=2&seed=3&names=Ann,Bob");
  await expect(page.getByTestId("seat-0")).toBeVisible();
  await life(page, 0, -20);
  await expect(page.getByTestId("game-over-winner")).toHaveText("Bob wins!");
  await life(page, 1, -20);
  await expect(page.getByTestId("game-over-winner")).toHaveText("It's a draw");
});

// @req PRE-010
test("One Piece: at 0 Life the tile says the next hit loses", async ({ page }) => {
  await page.goto("/play?quick=onepiece.standard&players=2&seed=3&names=Ann,Bob&start=1");
  await page.getByTestId("seat-0-minus").click();
  await expect(value(page, 0)).toHaveText("0");
  await expect(page.getByTestId("seat-0-limit")).toHaveText("0: next hit loses");
  await expect(page.getByTestId("game-over")).toHaveCount(0);
  await page.getByTestId("seat-0-minus").click();
  await expect(page.getByTestId("game-over-winner")).toHaveText("Bob wins!");
});
