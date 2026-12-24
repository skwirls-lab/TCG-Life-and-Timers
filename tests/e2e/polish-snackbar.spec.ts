// Undo after PASS sits in the action bar of the seat that passed (TMR-004).
// @req TMR-004 @req GAME-015
import { expect, test } from "@playwright/test";
import { menuTap } from "./support/menu";
import { gotoClockBoard, timerState } from "./support/timer";

// @req TMR-004
test("after PASS the seat that passed can undo it for 3 s, without covering its tile", async ({
  page,
}) => {
  await gotoClockBoard(page, "t.mode=bank&t.bankMs=600000");
  await menuTap(page, "timer-start");
  const a = (await timerState(page)).active;
  await page.getByTestId(`seat-${a}-pass`).click();
  const next = (a + 1) % 4;
  expect((await timerState(page)).active).toBe(next);

  // In the tile itself: nothing floats over the table.
  const undo = page.getByTestId(`seat-${a}-undo-pass`);
  await expect(undo).toBeVisible();
  await expect(undo).toHaveAccessibleName(/^Undo: passed to /);
  await expect(page.getByTestId("snackbar")).toHaveCount(0);
  await expect(page.getByTestId(`seat-${a}-respond`)).toBeVisible();

  // A second tap in the same spot right after PASS was meant for PASS: it does nothing.
  await undo.click();
  await page.getByTestId(`seat-${a}-respond`).click();
  expect((await timerState(page)).active).toBe(next);
  await expect(page.getByTestId(`seat-${a}-passback`)).toHaveCount(0);

  await page.clock.runFor(500);
  await undo.click();
  expect((await timerState(page)).active).toBe(a);
  await expect(undo).toHaveCount(0);

  // The offer ends after 3 s.
  await page.getByTestId(`seat-${a}-pass`).click();
  await page.clock.runFor(3100);
  await expect(page.getByTestId(`seat-${a}-undo-pass`)).toHaveCount(0);
});
