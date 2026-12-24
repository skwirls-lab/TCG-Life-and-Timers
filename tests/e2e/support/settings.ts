/** Settings page helpers. */
import type { Page } from "@playwright/test";

/** Show the rows behind every section's "Advanced" button that isn't open yet. */
export async function openAdvanced(page: Page): Promise<void> {
  const closed = page.locator('[data-testid^="settings-advanced-"][aria-expanded="false"]');
  await closed.first().waitFor();
  while ((await closed.count()) > 0) await closed.first().click();
}
