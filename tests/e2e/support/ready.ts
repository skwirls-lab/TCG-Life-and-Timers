import type { Page } from "@playwright/test";

/**
 * Wait until React runs the page. Every page is static HTML first: a control that is already in
 * that HTML (all of /settings) can be seen and clicked a moment before its handlers exist, and an
 * input in that moment is lost. `window.__tcg` is set by the page's own mount effect
 * (`usePageBoot`), so it marks the end of hydration on the launcher, /settings, /setup, /images
 * and /about. Call it after `page.goto` when the first step acts on such a control.
 */
export async function pageReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__tcg !== undefined);
}

/**
 * Closing a sheet or menu steps back over its own history entry (src/lib/hooks/overlayStack.ts) a
 * moment later. A `page.goto` before that is undone or fails with ERR_ABORTED: wait first.
 */
export async function overlaysSettled(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !(history.state as { overlay?: unknown } | null)?.overlay,
    undefined,
  );
}
