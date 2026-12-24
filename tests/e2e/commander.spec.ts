// @req CMD-001 @req CMD-002 @req CMD-003 @req CMD-004 @req CMD-005 @req SEAT-002 @req GAME-015
// PRD Appendix B Scenario 1 (commander parts) and Scenario 2 (partners) through the seat menu.
import { expect, test } from "@playwright/test";
import { addNumber, gotoHarness, openSeatMenu } from "./support/seatHarness";

const CONNER = 0;
const JP = 2;

test.describe("commander damage", () => {
  // @req CMD-001 @req CMD-004 @req GAME-015
  test("Scenario 1: JP takes 5 from Conner → life 35; undo reverts both", async ({ page }) => {
    await gotoHarness(page);
    await openSeatMenu(page, JP, "commander");
    await expect(page.getByTestId(`cmd-seat-${JP}`)).toContainText("Me");
    // Opponents first, clockwise from JP's left; JP's own commander last.
    const order = await page
      .getByTestId("cmd-grid")
      .locator("section")
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid));
    expect(order).toEqual(["cmd-seat-3", "cmd-seat-0", "cmd-seat-1", "cmd-seat-2"]);
    const cell = page.getByTestId(`cmd-cell-${CONNER}-0`);
    for (let i = 0; i < 5; i++) await cell.click();
    await expect(cell).toHaveAttribute("data-value", "5");
    await expect(cell).toContainText("5");
    await expect(page.getByTestId(`harness-value-${JP}`)).toHaveText("35");
    await expect(page.getByTestId(`harness-cmd-${JP}`)).toHaveText("5");

    await page.evaluate(() => window.__tcg!.dispatch({ type: "UNDO" }));
    await expect(cell).toHaveAttribute("data-value", "0");
    await expect(page.getByTestId(`harness-value-${JP}`)).toHaveText("40");
  });

  test("self-inflicted damage; −1, +5 and a typed number, each with its life", async ({ page }) => {
    await gotoHarness(page);
    await openSeatMenu(page, JP, "commander");
    const me = page.getByTestId(`cmd-cell-${JP}-0`);
    await me.click();
    await expect(me).toHaveAttribute("data-value", "1");
    const life = page.getByTestId(`harness-value-${JP}`);
    await page.getByTestId(`cmd-plus5-${JP}-0`).click();
    await expect(me).toHaveAttribute("data-value", "6");
    await expect(life).toHaveText("34");
    await page.getByTestId(`cmd-minus-${JP}-0`).click();
    await expect(me).toHaveAttribute("data-value", "5");
    await expect(life).toHaveText("35");

    // "Add number" adds to what is there.
    await addNumber(page, `${JP}-0`, "12");
    await expect(me).toHaveAttribute("data-value", "17");
    await expect(life).toHaveText("23");
    await addNumber(page, `${JP}-0`, "4", "sub");
    await expect(me).toHaveAttribute("data-value", "13");
    await expect(life).toHaveText("27");
    await addNumber(page, `${JP}-0`, "2", "set");
    await expect(me).toHaveAttribute("data-value", "2");
    await expect(life).toHaveText("38");
    // Back without a number changes nothing.
    await page.getByTestId(`cmd-amount-${JP}-0`).click();
    await expect(page.getByTestId("cmd-amount-value")).toHaveText("2");
    await page.getByTestId("cmd-amount-back").click();
    await expect(me).toHaveAttribute("data-value", "2");
  });

  // @req INP-004
  test("holding the value keeps adding and stops at the last point before 21", async ({ page }) => {
    const t0 = new Date("2026-01-01T12:00:00Z");
    await page.clock.install({ time: t0 });
    await gotoHarness(page);
    await openSeatMenu(page, JP, "commander");
    await page.clock.pauseAt(new Date(t0.getTime() + 60_000));
    const cell = page.getByTestId(`cmd-cell-${CONNER}-0`);
    const box = (await cell.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.clock.runFor(1000);
    const some = Number(await cell.getAttribute("data-value"));
    expect(some).toBeGreaterThanOrEqual(3);
    await page.clock.runFor(10_000);
    await page.mouse.up();
    await expect(cell).toHaveAttribute("data-value", "20");
    await expect(page.getByTestId(`harness-value-${JP}`)).toHaveText("20");
    await cell.click();
    await expect(page.getByTestId(`harness-seat-${JP}`)).toHaveAttribute("data-eliminated", "true");
  });

  // @req CMD-003 @req CMD-005
  test("Scenario 2: partners A/B — 12 + 12 alive, +9 from A eliminates", async ({ page }) => {
    await gotoHarness(page);
    await openSeatMenu(page, CONNER);
    await page.getByTestId("seat-commander-0").fill("A");
    await page.getByTestId("seat-partner-toggle").click();
    await page.getByTestId("seat-commander-1").fill("B");
    await page.getByTestId("seat-commander-1").press("Enter");
    await expect(page.getByTestId(`harness-seat-${CONNER}`)).toHaveAttribute(
      "data-commanders",
      "A|B",
    );
    await page.getByTestId("seat-menu-close").click();

    await openSeatMenu(page, JP, "commander");
    const a = page.getByTestId(`cmd-cell-${CONNER}-0`);
    const b = page.getByTestId(`cmd-cell-${CONNER}-1`);
    await expect(a).toContainText("A");
    await expect(b).toContainText("B");

    await addNumber(page, `${CONNER}-0`, "12");
    await addNumber(page, `${CONNER}-1`, "12");
    await expect(a).toHaveAttribute("data-value", "12");
    await expect(b).toHaveAttribute("data-value", "12");
    await expect(page.getByTestId(`harness-value-${JP}`)).toHaveText("16");
    await expect(page.getByTestId(`harness-seat-${JP}`)).toHaveAttribute(
      "data-eliminated",
      "false",
    );

    for (let i = 0; i < 4; i++) await a.click();
    await expect(a).toHaveAttribute("data-level", "warning");
    for (let i = 0; i < 5; i++) await a.click();
    await expect(a).toHaveAttribute("data-value", "21");
    await expect(page.getByTestId(`harness-seat-${JP}`)).toHaveAttribute("data-eliminated", "true");
    const cause = await page.evaluate(() => {
      const g = window.__tcg!.getState().session!.game;
      const c = g.seats[2]!.eliminatedCause;
      return c?.kind === "threshold"
        ? {
            counter: c.counterId,
            source: g.seats.find((s) => s.id === c.sourceSeatId)?.name,
            index: c.sourceIndex,
          }
        : c;
    });
    expect(cause).toEqual({ counter: "mtg.cmdDamage", source: "Conner", index: 0 });
  });
});

// @req CMD-002
test("long partner names fit on a narrow phone: short name shown, full name for screen readers", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await gotoHarness(page);
  await page.evaluate(() => {
    const g = window.__tcg!.getState().session!.game;
    window.__tcg!.dispatch({
      type: "SEAT_SET_COMMANDERS",
      seatId: g.seats[1]!.id,
      commanders: ["Rowan, Scholar of Sparks", "Will, Scholar of Frost"],
    });
  });
  await openSeatMenu(page, JP, "commander");
  // The partner seat takes a full row; each half shows the short name without clipping.
  await expect(page.getByTestId("cmd-cell-1-0-name")).toHaveText("Rowan");
  await expect(page.getByTestId("cmd-cell-1-1-name")).toHaveText("Will");
  for (const id of ["cmd-cell-1-0-name", "cmd-cell-1-1-name"]) {
    const fits = await page
      .getByTestId(id)
      .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1);
    expect(fits, id).toBe(true);
  }
  await expect(page.getByTestId("cmd-cell-1-0")).toContainText("Rowan, Scholar of Sparks"); // sr-only
  const row = await page.getByTestId("cmd-seat-1").boundingBox();
  const grid = await page.getByTestId("cmd-grid").boundingBox();
  expect(row!.width).toBeGreaterThan(grid!.width * 0.9);
});

// @req CMD-003 @req SEAT-004
test("commanders somebody played before are one tap away in the seat panel", async ({ page }) => {
  const table = "/play?quick=mtg.commander&players=2&seed=7&names=Ada,Ben";
  await page.goto(table);
  await expect(page.getByTestId("seat-0-name")).toBeVisible();
  const first = await page.evaluate(() => {
    const game = window.__tcg!.getState().session!.game;
    const [ada, ben] = game.seats.map((s) => s.id);
    const all: Record<string, unknown>[] = [
      { type: "SEAT_SET_COMMANDERS", seatId: ada, commanders: ["Atraxa, Praetors' Voice"] },
      { type: "COUNTER_ADD", counterId: "mtg.life", seatId: ben, delta: -3 },
      { type: "CONCEDE", seatId: ben },
    ];
    for (const a of all) window.__tcg!.dispatch(a as never);
    return game.id;
  });
  await expect(page.getByTestId("game-over")).toBeVisible();
  await page.evaluate(() => window.__tcgRecordsIdle?.());

  // Another seed: game ids are random numbers too.
  await page.goto(table.replace("seed=7", "seed=8"));
  await expect
    .poll(() => page.evaluate(() => window.__tcg?.getState().session?.game.id))
    .not.toBe(first);
  await page.getByTestId("seat-1-name").click();
  await expect(page.getByTestId("seat-commander-0")).toBeVisible();
  await expect(page.getByTestId("seat-played-0")).toHaveCount(0); // Ben never named one
  await page.getByTestId("seat-menu-close").click();
  await page.getByTestId("seat-0-name").click();
  await page.getByTestId("seat-played-0").click();
  await expect(page.getByTestId("seat-commander-0")).toHaveValue("Atraxa, Praetors' Voice");
  await expect(page.getByTestId("seat-played-0")).toHaveCount(0); // already on the seat
});
