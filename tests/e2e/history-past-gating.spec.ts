// @req HIST-007 @req HIST-021 @req HIST-022 @req HIST-023 @req HIST-024 @req HIST-006 @req PAY-001
// @req A11Y-002
/** §17.2 free-tier states with the entitlement policy set to TIERED (free user). */
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";
import { seedFixtures } from "./support/records";

test.use({ timezoneId: "UTC" });

test.beforeEach(async ({ page }) => {
  await seedFixtures(page, "&policy=tiered");
  await expect(page.getByTestId("harness-policy")).toContainText("TIERED");
});

test("games: the most recent 5 are viewable, then the unlock row (HIST-007)", async ({ page }) => {
  await expect(page.getByTestId("game-card")).toHaveCount(5);
  await expect(page.getByTestId("games-more-locked")).toHaveText(
    "21 older games are saved. See them with Pro",
  );
  await expectNoSeriousA11yViolations(page);
  // Upgrading reveals everything immediately.
  await page.getByTestId("harness-policy").click();
  await expect(page.getByTestId("game-card")).toHaveCount(26);
  await expect(page.getByTestId("games-more-locked")).toHaveCount(0);
});

test("players W/L is free; player detail is a blurred preview", async ({ page }) => {
  await page.getByTestId("past-tabs-players").click();
  // Everybody's win rate counts every game, not only the 5 that open.
  const ana = page.locator('[data-identity="p:p-ana"]');
  await expect(ana).toContainText("24 games");
  await expect(ana.getByTestId("player-pct")).toHaveText("43%");
  await ana.getByTestId("player-open").click();
  const locked = page.getByTestId("player-detail-locked");
  await expect(locked).toHaveAttribute("data-locked", "true");
  await expect(page.getByTestId("player-detail-locked-unlock")).toHaveAttribute("href", "/pro");
  await expectNoSeriousA11yViolations(page);
});

test("decks: the preview counts every game; details need Pro", async ({ page }) => {
  await page.getByTestId("past-tabs-decks").click();
  // The decks (Toxrill, Krenko, Kaalia) were played in the oldest games, which don't open.
  const rows = page.getByTestId("deck-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("12 games");
  await expect(rows.first().getByRole("button")).toHaveCount(0);
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("harness-policy").click();
  await expect(rows.first().getByRole("button")).toHaveCount(1);
});

test("insights: summary tiles free, the dashboard locked", async ({ page }) => {
  await page.getByTestId("past-tabs-insights").click();
  await expect(page.getByTestId("ins-games")).toHaveText("26");
  await expect(page.getByTestId("insights-locked")).toHaveAttribute("data-locked", "true");
  await expect(page.getByTestId("insights-locked-unlock")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
});

test("filters: date range only; export locked", async ({ page }) => {
  await page.getByTestId("past-filter").click();
  const sheet = page.getByTestId("filter-sheet");
  await expect(sheet.getByTestId("filter-pro-only")).toBeVisible();
  await expect(sheet.getByTestId("filter-preset-mtg.constructed")).toBeDisabled();
  await expect(sheet.getByTestId("filter-outcome-draw")).toBeDisabled();
  // Date range (fixtures end at 20:00 UTC on Sep 2..27, 2026): Sep 14–21 = the B games.
  await sheet.getByTestId("filter-from").fill("2026-09-14");
  await sheet.getByTestId("filter-to").fill("2026-09-21");
  await expectNoSeriousA11yViolations(page);
  await sheet.getByTestId("filter-apply").click();
  // The 8 B games match, but none of them is one of the 5 that open: a filter never opens more.
  await expect(page.getByTestId("games-more-locked")).toContainText("8 older games");
  await expect(page.getByTestId("game-card")).toHaveCount(0);
  await expect(page.getByTestId("filter-chip-date")).toBeVisible();
  // The stats do follow the date range.
  await page.getByTestId("past-tabs-insights").click();
  await expect(page.getByTestId("ins-games")).toHaveText("8");

  await page.getByTestId("past-export").click();
  await expect(page.getByTestId("export-locked")).toHaveAttribute("data-locked", "true");
  await expectNoSeriousA11yViolations(page);
});
