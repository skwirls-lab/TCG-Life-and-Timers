// @req INP-001 @req INP-002 @req INP-004 @req LIFE-004 @req TMR-003 @req TMR-005
/**
 * Up to eight people touch one phone: every board control has to work while another finger is
 * already on the screen (browsers make no `click` for a second finger), and a finger that slides
 * a little still counts.
 */
import { expect, test, type Page } from "@playwright/test";
import { touchInput, type Finger } from "./support/touch";

const BASE =
  "/play?quick=mtg.commander&players=4&seed=7&names=Conner,Josh,JP,Bethany&s.hideSystemBars=0";
const CLOCKS = "&t.mode=bank&t.bankMs=1500000&t.blockersWindow=1";

const value = (page: Page, i: number) => page.getByTestId(`seat-${i}-value`);

async function centre(page: Page, testId: string, id: number): Promise<Finger> {
  const box = (await page.getByTestId(testId).boundingBox())!;
  return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The seat on turn, and another one. */
async function seats(page: Page) {
  return page.evaluate(() => {
    const g = window.__tcg!.getState().session!.game;
    const active = g.seats.findIndex((s) => s.id === g.turn.activeSeat);
    return { active, other: (active + 1) % g.seats.length, third: (active + 2) % g.seats.length };
  });
}

test.describe("while another finger is on the screen", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(BASE + CLOCKS);
    await expect(value(page, 3)).toHaveText("40");
    await page.evaluate(() => window.__tcg!.dispatch({ type: "START_GAME" }));
  });

  /**
   * One finger rests on a seat; a second one taps `testId`. Resolves while the first is still
   * down; call the result to lift it.
   */
  async function tapWithSecondFinger(page: Page, testId: string, restSeat: number) {
    const touch = await touchInput(page);
    const rest = await centre(page, `seat-${restSeat}-plus`, 1);
    const second = await centre(page, testId, 2);
    await touch.down([rest]);
    await touch.add([rest], second);
    await touch.lift(second);
    return () => touch.up();
  }

  test("PASS passes the turn, and its Undo takes it back", async ({ page }) => {
    const { active, other, third } = await seats(page);
    let release = await tapWithSecondFinger(page, `seat-${active}-pass`, third);
    await expect(page.getByTestId(`seat-${other}`)).toHaveAttribute("data-active", "true");
    await release();
    await page.waitForTimeout(400); // an Undo right under a PASS tap is ignored at first
    release = await tapWithSecondFinger(page, `seat-${active}-undo-pass`, third);
    await expect(page.getByTestId(`seat-${active}`)).toHaveAttribute("data-active", "true");
    await release();
  });

  test("Respond, Pass back, Attack and Blockers declared", async ({ page }) => {
    const { active, other, third } = await seats(page);
    let release = await tapWithSecondFinger(page, `seat-${other}-respond`, third);
    await expect(page.getByTestId(`seat-${other}-passback`)).toBeVisible();
    await release();
    release = await tapWithSecondFinger(page, `seat-${other}-passback`, third);
    await expect(page.getByTestId(`seat-${active}-pass`)).toBeVisible();
    await release();
    release = await tapWithSecondFinger(page, `seat-${active}-attack`, third);
    await expect(page.getByTestId(`seat-${other}-declared`)).toBeVisible();
    await release();
    release = await tapWithSecondFinger(page, `seat-${other}-declared`, third);
    await expect(page.getByTestId(`seat-${other}-declared`)).toHaveCount(0);
    await release();
  });

  test("the name, the damage grid and the menu button open their panels once", async ({ page }) => {
    const { other, third } = await seats(page);
    let release = await tapWithSecondFinger(page, `seat-${other}-name`, third);
    await expect(page.getByTestId("seat-menu-panel-player")).toBeVisible();
    await release();
    await page.getByTestId("seat-menu-close").click();
    release = await tapWithSecondFinger(page, `seat-${other}-cmdgrid`, third);
    await expect(page.getByTestId("seat-menu-panel-commander")).toBeVisible();
    await release();
    await page.getByTestId("seat-menu-close").click();
    release = await tapWithSecondFinger(page, "center-menu", third);
    await expect(page.getByTestId("center-menu-panel")).toBeVisible();
    await release();
    await expect(page.getByTestId("center-menu-panel")).toBeVisible();
  });
});

test("a tap that slides still counts, on the +/− halves and on PASS (INP-001)", async ({
  page,
}) => {
  await page.goto(BASE + CLOCKS);
  await expect(value(page, 1)).toHaveText("40");
  const touch = await touchInput(page);
  const plus = await centre(page, "seat-1-plus", 1);
  await touch.down([plus]);
  await touch.move([{ ...plus, x: plus.x + 9, y: plus.y + 14 }]);
  await touch.up();
  await expect(value(page, 1)).toHaveText("41");

  await page.evaluate(() => window.__tcg!.dispatch({ type: "START_GAME" }));
  const { active, other } = await seats(page);
  const pass = await centre(page, `seat-${active}-pass`, 1);
  await touch.down([pass]);
  await touch.move([{ ...pass, x: pass.x + 6, y: pass.y + 12 }]);
  await touch.up();
  await expect(page.getByTestId(`seat-${other}`)).toHaveAttribute("data-active", "true");
});

test("the board never scrolls or zooms under a finger (INP-002)", async ({ page }) => {
  await page.goto(BASE);
  await expect(value(page, 1)).toHaveText("40");
  const action = await page.getByTestId("board").evaluate((el) => getComputedStyle(el).touchAction);
  expect(action).toBe("none");
});

test("a held − stops before it knocks the player out; the next tap goes on (INP-004)", async ({
  page,
}) => {
  const t0 = new Date("2026-01-01T12:00:00Z");
  await page.clock.install({ time: t0 });
  await page.goto(BASE);
  await expect(value(page, 1)).toHaveText("40");
  await page.clock.pauseAt(new Date(t0.getTime() + 60_000));
  const touch = await touchInput(page);
  const minus = await centre(page, "seat-1-minus", 1);
  await touch.down([minus]);
  await page.clock.runFor(900); // −10 at 500 ms, −10 at 900 ms
  await expect(value(page, 1)).toHaveText("20");
  // A finger drifts while it rests: the hold goes on.
  await touch.move([{ ...minus, x: minus.x + 10, y: minus.y + 10 }]);
  await page.clock.runFor(10_000);
  await touch.up();
  await expect(value(page, 1)).toHaveText("1");
  await expect(page.getByTestId("seat-1-eliminated")).toHaveCount(0);
  await touch.down([minus]);
  await touch.up();
  await expect(value(page, 1)).toHaveText("0");
  await expect(page.getByTestId("seat-1-eliminated")).toBeVisible();
});
