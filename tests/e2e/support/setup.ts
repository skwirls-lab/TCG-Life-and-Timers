import { expect, type Page } from "@playwright/test";

/** Setup, seats step: open a seat's second line (profile, partner, more). */
export async function openSeat(page: Page, seat: number) {
  await page.getByTestId(`setup-seat-${seat}-name`).click();
  await expect(page.getByTestId(`setup-seat-${seat}`)).toHaveAttribute("data-active", "true");
}

/** Load a saved profile with its first fitting deck into a seat. */
export async function loadProfile(page: Page, seat: number, name: string) {
  await openSeat(page, seat);
  await page.getByTestId(`setup-seat-${seat}-load`).click();
  await page.getByTestId("profile-picker").getByRole("button", { name, exact: true }).click();
  await page.getByTestId("deck-option-0").click();
  await expect(page.getByTestId(`setup-seat-${seat}-name`)).toHaveValue(name);
  await expect(page.getByTestId("profile-picker")).toHaveCount(0);
}

/** One of the actions in a seat's sheet: "up", "down", "remove"… */
export async function seatAction(page: Page, seat: number, action: string) {
  await page.getByTestId(`setup-seat-${seat}-color`).click();
  await page.getByTestId(`setup-seat-sheet-${action}`).click();
  const close = page.getByTestId("setup-seat-sheet-close");
  if (await close.count()) await close.click();
  await expect(page.getByTestId("setup-seat-sheet")).toHaveCount(0);
}

/** Options step: every clock field (the named clocks are one tap, `setup-clock-casual`…). */
export async function customClock(page: Page) {
  await page.getByTestId("setup-clock-custom").click();
  await expect(page.getByTestId("setup-clock-fields")).toBeVisible();
}
