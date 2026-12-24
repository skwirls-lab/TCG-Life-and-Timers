// T8.3 consent-gated analytics and error reporting (route interception).
// @req LEG-004 @req REL-005
import { expect, test, type Page } from "@playwright/test";
import { routedRequests } from "./support/network";

test.use(routedRequests);

const TELEMETRY_HOSTS =
  /(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|firebaseinstallations\.googleapis\.com|firebase\.googleapis\.com|ingest\.sentry\.io)$/;

/** Intercepts every analytics / Sentry request (nothing leaves the sandbox) and counts them. */
async function interceptTelemetry(page: Page): Promise<string[]> {
  const hits: string[] = [];
  await page.context().route(
    (url) => TELEMETRY_HOSTS.test(url.hostname),
    async (route) => {
      hits.push(route.request().url());
      const isScript = route.request().resourceType() === "script";
      await route.fulfill({
        status: 200,
        contentType: isScript ? "application/javascript" : "application/json",
        body: isScript ? "" : "{}",
      });
    },
  );
  return hits;
}

const QUICK = "/play?quick=mtg.commander&players=4&seed=7";

/** The question is asked on the home screen, once a game has been finished on this device. */
async function finishAGame(page: Page): Promise<void> {
  await page.goto("/play?quick=mtg.commander&players=2&seed=7");
  await expect(page.getByTestId("board")).toBeVisible();
  await page.evaluate(() => {
    const seat = window.__tcg!.getState().session!.game.seats[0]!.id;
    window.__tcg!.dispatch({ type: "CONCEDE", seatId: seat });
  });
  await expect(page.getByTestId("game-over")).toBeVisible();
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("tcg-life");
        open.onsuccess = () => {
          const count = open.result.transaction("records").objectStore("records").count();
          count.onsuccess = () => resolve(count.result > 0);
        };
      }),
  );
  await page.goto("/");
}

test("not configured: no banner and no telemetry requests at all", async ({ page }) => {
  const hits = await interceptTelemetry(page);
  await page.goto("/");
  await expect(page.getByTestId("launcher")).toBeVisible();
  await page.goto(QUICK);
  await page.getByTestId("seat-0-plus").click();
  await page.goto("/privacy");
  await expect(page.getByTestId("consent-status")).toHaveAttribute("data-state", "unconfigured");
  await expect(page.getByTestId("consent-banner")).toHaveCount(0);
  expect(hits).toEqual([]);
});

test("configured: nothing is requested before consent, then telemetry starts", async ({ page }) => {
  const hits = await interceptTelemetry(page);
  await page.goto("/?telemetry=1");
  const banner = page.getByTestId("consent-banner");
  // A first visit isn't interrupted, and neither is a game or any other screen.
  await expect(page.getByTestId("launcher")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(banner).toHaveCount(0);
  await finishAGame(page);
  await expect(banner).toBeVisible();
  // The card has real padding (it once lost it to the safe-area class).
  const card = (await banner.boundingBox())!;
  const heading = (await banner.getByRole("heading").boundingBox())!;
  expect(heading.x - card.x).toBeGreaterThanOrEqual(12);
  await page.goto("/settings");
  await expect(page.getByTestId("settings")).toBeVisible();
  await expect(banner).toHaveCount(0);
  await page.goto("/");
  await expect(banner).toBeVisible();
  expect(hits).toEqual([]);

  await page.getByTestId("consent-allow").click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => hits.length, { timeout: 15_000 }).toBeGreaterThan(0);
  // The choice persists: the banner stays away after a reload.
  await page.reload();
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test("declining keeps everything off; consent can be changed later on /privacy", async ({
  page,
}) => {
  const hits = await interceptTelemetry(page);
  await page.goto("/?telemetry=1");
  await page.waitForLoadState("networkidle"); // the test flag is remembered once the app runs
  await finishAGame(page);
  await page.getByTestId("consent-deny").click();
  await expect(page.getByTestId("consent-banner")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("launcher")).toBeVisible();
  await expect(page.getByTestId("consent-banner")).toHaveCount(0);
  await page.goto("/privacy");
  await expect(page.getByTestId("consent-status")).toHaveAttribute("data-state", "denied");
  expect(hits).toEqual([]);

  await page.getByTestId("consent-grant").click();
  await expect(page.getByTestId("consent-status")).toHaveAttribute("data-state", "granted");
  await expect.poll(() => hits.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.getByTestId("consent-withdraw").click();
  await expect(page.getByTestId("consent-status")).toHaveAttribute("data-state", "denied");
});

test("the banner links to the privacy policy", async ({ page }) => {
  await page.goto("/?telemetry=1");
  await page.waitForLoadState("networkidle"); // the test flag is remembered once the app runs
  await finishAGame(page);
  await page.getByTestId("consent-learn-more").click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByTestId("consent-status")).toHaveAttribute("data-state", "unset");
});
