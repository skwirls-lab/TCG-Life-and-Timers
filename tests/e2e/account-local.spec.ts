// /account and /feedback without cloud configuration (normal build): everything local still works.
// @req AUTH-002 @req AUTH-006 @req A11Y-002
import { readFileSync } from "node:fs";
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

  // Owner review, feature 8: "Export my data" can be brought back.
  test("a backup comes back after everything was removed; a wrong file changes nothing", async ({
    page,
  }) => {
    await page.goto("/profiles");
    await page.getByTestId("profile-new").click();
    await page.getByTestId("profile-name-input").fill("Guest Gina");
    await page.getByTestId("profile-save").click();
    await expect(page.getByTestId("deck-new")).toBeVisible();

    // Settings → Backup leads here.
    await page.goto("/settings");
    await page.getByTestId("setting-exportData-control").click();
    await expect(page).toHaveURL(/\/account#backup$/);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("account-export").click(),
    ]);
    const backup = readFileSync(await download.path());

    await page.getByTestId("account-remove-data").click();
    await page.getByTestId("account-remove-confirm").click();
    await expect(page.getByTestId("account-remove-data")).toContainText("was removed");

    const pick = (body: Buffer) =>
      page
        .getByTestId("account-restore-file")
        .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: body });
    await pick(Buffer.from('{"format":"something-else"}'));
    await expect(page.getByTestId("account-restore")).toContainText("isn't a backup");
    await expect(page.getByTestId("restore-sheet")).toHaveCount(0);

    await pick(backup);
    await expect(page.getByTestId("restore-profiles")).toContainText("1 profile");
    await expect(page.getByTestId("restore-profiles")).toContainText("1 new");
    await expectNoSeriousA11yViolations(page);
    await page.getByTestId("restore-confirm").click();
    await expect(page.getByTestId("account-restore")).toContainText("is restored");
    // The same file again: nothing is doubled.
    await pick(backup);
    await expect(page.getByTestId("restore-note")).toContainText("already on this device");
    await page.getByTestId("restore-confirm").click();
    // The sheet steps the browser history back as it closes; a goto() before that would be aborted.
    await expect(page.getByTestId("restore-confirm")).toHaveCount(0);
    await page.waitForFunction(
      () => !(window.history.state as { overlay?: string } | null)?.overlay,
    );

    await page.goto("/profiles");
    await expect(page.getByTestId("profiles-page")).toContainText("Guest Gina");
    await expect(page.locator('[data-testid^="profile-row-"]')).toHaveCount(1);
  });

  // @req AUTH-005
  test("Delete account explains itself to a guest", async ({ page }) => {
    await page.goto("/account#delete-account");
    await expect(page.getByTestId("account-delete-guest")).toContainText("no account to delete");
  });
});
