// /account and /feedback without cloud configuration (normal build): everything local still works.
// @req AUTH-002 @req AUTH-006 @req A11Y-002
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";

test.describe("account without cloud config", () => {
  // @req AUTH-002
  test("account shows the not-configured state without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto("/account");
    await expect(page.getByTestId("account-unconfigured")).toBeVisible();
    await expect(page.getByTestId("account-signin")).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);

    // AUTH-006: export still works locally.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("account-export").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.json$/);

    await page.getByTestId("account-feedback-link").click();
    await expect(page.getByTestId("feedback-page")).toBeVisible();
    await expect(page.getByTestId("feedback-status")).toContainText("isn't available");
    await expect(page.getByTestId("feedback-send")).toBeDisabled();
    await expectNoSeriousA11yViolations(page);
    expect(errors).toEqual([]);
  });

  // @req AUTH-004 @req AUTH-006
  test("a guest removes everything from the Settings link, after being told what goes", async ({
    page,
  }) => {
    await page.goto("/profiles");
    await page.getByTestId("profile-new").click();
    await page.getByTestId("profile-name-input").fill("Guest Gina");
    await page.getByTestId("profile-save").click();
    await expect(page.getByTestId("deck-new")).toBeVisible();

    await page.goto("/account#remove-data");
    const panel = page.getByTestId("account-remove-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toBeFocused();
    await expect(panel).toContainText("1 profile");
    await expect(panel).toContainText("can't be brought back");
    await expectNoSeriousA11yViolations(page);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("account-export-first").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.json$/);
    await page.getByTestId("account-remove-confirm").click();
    await expect(page.getByTestId("account-remove-data")).toContainText("was removed");

    await page.goto("/profiles");
    await expect(page.getByTestId("profiles-page")).toBeVisible();
    await expect(page.getByTestId("profiles-page")).not.toContainText("Guest Gina");
  });

  // @req AUTH-005
  test("Delete account explains itself to a guest", async ({ page }) => {
    await page.goto("/account#delete-account");
    await expect(page.getByTestId("account-delete-guest")).toContainText("no account to delete");
  });
});
