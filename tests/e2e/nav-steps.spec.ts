// Back goes one step back inside a page (phone Back and the header arrow alike), survives a
// reload, never needs a press that does nothing, and asks before unsaved changes are lost.
// @req SEAT-005 @req A11Y-002
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";
import { deckRow, gameRow, idbAll, idbPut, profileRow } from "./support/idb";

const onStep = (page: Page, step: string) =>
  expect(page.getByTestId(`setup-step-${step}`)).toBeAttached();
/** Give history traversals of closed sheets and steps time to land. */
const settle = (page: Page) => page.waitForTimeout(150);

async function toSeats(page: Page) {
  await page.goto("/");
  await page.getByTestId("launcher-new").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await onStep(page, "seats");
}

test("setup: Back and the arrow retrace the steps with what was typed, then leave", async ({
  page,
}) => {
  await toSeats(page);
  await page.getByTestId("setup-seat-0-name").fill("Ann");
  await page.goBack();
  await onStep(page, "players");
  await page.getByTestId("setup-next").click();
  await expect(page.getByTestId("setup-seat-0-name")).toHaveValue("Ann");
  // A sheet on a step closes first.
  await page.getByTestId("setup-seat-0-color").click();
  await expect(page.getByTestId("setup-seat-sheet")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("setup-seat-sheet")).toHaveCount(0);
  await onStep(page, "seats");
  await page.getByTestId("page-back").click();
  await onStep(page, "players");
  await settle(page);
  await page.goBack();
  await onStep(page, "preset");
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
});

test("setup: a reload stays on the step with everything typed, and Back still works", async ({
  page,
}) => {
  await toSeats(page);
  await page.getByTestId("setup-seat-2-name").fill("Cid");
  await page.reload();
  await onStep(page, "seats");
  await expect(page.getByTestId("setup-seat-2-name")).toHaveValue("Cid");
  await page.goBack();
  await onStep(page, "players");
  await page.goBack();
  await onStep(page, "preset");
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
  // A new game is a new game, also after a reload.
  await page.getByTestId("launcher-new").click();
  await onStep(page, "preset");
  await page.reload();
  await onStep(page, "preset");
  await settle(page);
  await page.getByTestId("setup-tab-seats").click();
  await expect(page.getByTestId("setup-seat-2-name")).toHaveValue("");
});

test("setup: a detour (home, then Back) comes back to the same step; the board is one Back away", async ({
  page,
}) => {
  await toSeats(page);
  await page.getByTestId("setup-seat-1-name").fill("Ben");
  await page.getByTestId("page-home").click();
  await expect(page.getByTestId("launcher")).toBeVisible();
  await page.goBack();
  await onStep(page, "seats");
  await expect(page.getByTestId("setup-seat-1-name")).toHaveValue("Ben");
  await page.getByTestId("setup-start-game").click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByTestId("board")).toBeVisible();
  await page.goBack();
  await onStep(page, "preset");
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
});

test("a reload with a sheet open: the next Back isn't wasted on it", async ({ page }) => {
  await toSeats(page);
  await page.getByTestId("setup-seat-0-color").click();
  await expect(page.getByTestId("setup-seat-sheet")).toBeVisible();
  await page.reload();
  await onStep(page, "seats");
  await expect(page.getByTestId("setup-seat-sheet")).toHaveCount(0);
  await settle(page);
  await page.goBack();
  await onStep(page, "players");
});

test("profiles: list → profile → deck, one Back each; a reload starts at the list", async ({
  page,
}) => {
  await page.goto("/");
  await idbPut(page, {
    profiles: [profileRow("p1", "Dana")],
    decks: [deckRow("d1", "p1", "Superfriends", ["Atraxa"])],
  });
  await page.getByTestId("launcher-link-profiles").click();
  await page.getByTestId("profile-row-0").click();
  await page.getByTestId("deck-row-0").click();
  await expect(page.getByTestId("deck-editor")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("profile-editor")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("profile-row-0")).toBeVisible();
  await settle(page);
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
});

test("profiles: unsaved changes ask for the arrow, phone Back and the brand mark", async ({
  page,
}) => {
  await page.goto("/");
  await idbPut(page, { profiles: [profileRow("p1", "Dana")] });
  await page.goto("/profiles");
  await page.getByTestId("profile-row-0").click();
  const name = page.getByTestId("profile-name-input");
  const guard = page.getByTestId("leave-guard");
  await expect(page.getByTestId("profile-save")).toHaveText("Saved");
  await expect(name).toHaveValue("Dana");
  await name.fill("Dana K");
  await expect(page.getByTestId("profile-save")).toHaveText("Save");

  await page.goBack();
  await expect(guard).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("leave-guard-stay").click();
  await expect(guard).toHaveCount(0);
  await expect(name).toHaveValue("Dana K");
  await settle(page);

  await page.getByTestId("page-home").click();
  await expect(guard).toBeVisible();
  await page.goBack(); // Back on the question means "stay"
  await expect(guard).toHaveCount(0);
  await expect(name).toHaveValue("Dana K");
  await settle(page);

  await page.getByTestId("page-back").click();
  await page.getByTestId("leave-guard-leave").click();
  await expect(page.getByTestId("profile-row-0")).toContainText("Dana");
  await expect(page.getByTestId("profile-row-0")).not.toContainText("Dana K");
  await settle(page);

  await page.getByTestId("profile-row-0").click();
  await name.fill("Dana K");
  await page.goBack();
  await page.getByTestId("leave-guard-save").click();
  await expect(page.getByTestId("profile-row-0")).toContainText("Dana K");
});

// @req PROF-010
test("a deck opened from a renamed profile keeps the name; a deleted deck can be undone", async ({
  page,
}) => {
  await page.goto("/");
  await idbPut(page, {
    profiles: [profileRow("p1", "Dana")],
    decks: [deckRow("d1", "p1", "Superfriends", ["Atraxa"], { lastUsedAt: 7 })],
  });
  await page.goto("/profiles");
  await page.getByTestId("profile-row-0").click();
  await expect(page.getByTestId("profile-name-input")).toHaveValue("Dana");
  await page.getByTestId("profile-name-input").fill("Dana K");
  await page.getByTestId("deck-row-0").click();
  await expect(page.getByTestId("deck-name-input")).toHaveValue("Superfriends");
  await page.getByTestId("deck-delete").click();
  await expect(page.getByTestId("profile-name-input")).toHaveValue("Dana K");
  await expect(page.getByTestId("deck-row-0")).toHaveCount(0);
  await page.getByTestId("snackbar").getByTestId("snackbar-action").click();
  await expect(page.getByTestId("deck-row-0")).toContainText("Superfriends");
  const [deck] = await idbAll<Record<string, unknown>>(page, "decks");
  expect(deck).toMatchObject({ id: "d1", profileId: "p1", commanders: ["Atraxa"], lastUsedAt: 7 });

  // A new deck nobody named is called after its commander.
  await page.getByTestId("deck-new").click();
  await page.getByTestId("deck-commander-0").fill("Krenko, Mob Boss");
  await page.getByTestId("deck-save").click();
  await expect(page.getByTestId("deck-row-1")).toContainText("Krenko, Mob Boss");
});

test("settings: a sub-page closes with Back", async ({ page }) => {
  await page.goto("/play?quick=mtg.commander&players=4&names=A,B,C,D");
  await expect.poll(async () => (await idbAll(page, "games")).length).toBe(1);
  await page.goto("/");
  await page.getByTestId("launcher-link-settings").click();
  // Further down the page: the sub-page opens at its top, and Back returns to the same place.
  const row = page.getByTestId("setting-counters-control");
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page);
  const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
  const before = await scrollY();
  expect(before).toBeGreaterThan(0);
  await row.click();
  await expect(page.getByTestId("settings-sub-counters")).toBeVisible();
  expect(await scrollY()).toBe(0);
  await page.goBack();
  await expect(page.getByTestId("settings")).toBeVisible();
  await expect.poll(scrollY).toBe(before);
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
});

test("history: a game's details close with Back and with the arrow", async ({ page }) => {
  await page.goto("/");
  await idbPut(page, { records: [gameRow(1, [{ name: "Ann" }, { name: "Ben" }])] });
  await page.getByTestId("launcher-link-history").click();
  await page.getByTestId("history-segment-past").click();
  for (const close of [() => page.goBack(), () => page.getByTestId("page-back").click()]) {
    await page.getByTestId("game-card").click();
    await expect(page.getByTestId("past-game-detail")).toBeVisible();
    await close();
    await expect(page.getByTestId("game-card")).toBeVisible();
    await settle(page);
  }
  await page.goBack();
  await expect(page.getByTestId("launcher")).toBeVisible();
});

// @req CUS-001
test("game type editor: phone Back and the brand mark ask; saving a new one keeps its address", async ({
  page,
}) => {
  await page.goto("/builder");
  await page.getByTestId("builder-new").click();
  await expect(page).toHaveURL(/\/builder\/edit/);
  await page.getByTestId("editor-name").fill("House rules");
  await page.getByTestId("page-home").click();
  await page.getByTestId("leave-guard-stay").click();
  await settle(page);
  await page.goBack();
  await expect(page.getByTestId("leave-guard")).toBeVisible();
  await page.getByTestId("leave-guard-stay").click();
  await settle(page);
  await expect(page.getByTestId("editor-name")).toHaveValue("House rules");
  await page.getByTestId("editor-save").click();
  await expect(page).toHaveURL(/\/builder\/edit\?id=custom\./);
  await page.reload();
  await expect(page.getByTestId("editor-name")).toHaveValue("House rules");
  await page.getByTestId("page-back").click();
  await expect(page).toHaveURL(/\/builder$/);
});
