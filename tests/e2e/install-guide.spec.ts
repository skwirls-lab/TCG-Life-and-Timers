// Install guide: the launcher's "Install TCGTempo" entry and Settings → Install app open a sheet
// with steps for the visitor's platform; hidden when the app already runs installed.
// @req PWA-003
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./support/axe";

const UA = {
  iosSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  iosChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  desktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

async function openGuide(page: Page) {
  await page.goto("/");
  await page.getByTestId("launcher-install").click();
  const body = page.getByTestId("install-guide-body");
  await expect(body).toBeVisible();
  return body;
}

/** A synthetic `beforeinstallprompt` (Chromium only fires the real one when installable). */
async function fireInstallPrompt(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __promptCalls: number };
    w.__promptCalls = 0;
    const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    e.prompt = async () => {
      w.__promptCalls += 1;
    };
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(e);
  });
}

test.describe("iPhone Safari", () => {
  test.use({ userAgent: UA.iosSafari });

  test("shows Share → Add to Home Screen, and axe is clean", async ({ page }) => {
    const body = await openGuide(page);
    await expect(body).toHaveAttribute("data-platform", "iosSafari");
    const steps = page.getByTestId("install-guide-steps").locator("li");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText("Share");
    await expect(steps.nth(1)).toContainText("Add to Home Screen");
    await expect(page.getByTestId("install-guide-safari-note")).toHaveCount(0);
    await expect(page.getByTestId("install-guide-install")).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);
    await page.getByTestId("install-guide-done").click();
    await expect(page.getByTestId("install-guide")).toHaveCount(0);
  });
});

test.describe("iPhone, another browser", () => {
  test.use({ userAgent: UA.iosChrome });

  test("uses its own Share button, with Safari as the fallback", async ({ page }) => {
    const body = await openGuide(page);
    await expect(body).toHaveAttribute("data-platform", "iosOther");
    await expect(page.getByTestId("install-guide-safari-note")).toContainText("iOS 16.4");
    await expect(page.getByTestId("install-guide-steps")).toContainText("Share button");
    await expect(page.getByTestId("install-guide-steps")).toContainText("Open this page in Safari");
  });
});

test.describe("Android Chrome", () => {
  test.use({ userAgent: UA.android });

  test("menu steps without a captured prompt", async ({ page }) => {
    const body = await openGuide(page);
    await expect(body).toHaveAttribute("data-platform", "android");
    await expect(page.getByTestId("install-guide-steps")).toContainText("Install app");
    await expect(page.getByTestId("install-guide-install")).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);
  });

  test("one-tap Install when the browser offered beforeinstallprompt", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("launcher-install")).toBeVisible();
    await fireInstallPrompt(page);
    await page.getByTestId("launcher-install").click();
    const install = page.getByTestId("install-guide-install");
    await expect(install).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await install.click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __promptCalls: number }).__promptCalls),
      )
      .toBe(1);
    // Accepted: the sheet closes; once the app reports installed, the entry goes away.
    await expect(page.getByTestId("install-guide")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.getByTestId("launcher-install")).toHaveCount(0);
  });
});

test.describe("desktop", () => {
  test.use({ userAgent: UA.desktop });

  test("points at the address bar's install icon; also opens from Settings", async ({ page }) => {
    await page.goto("/settings");
    const row = page.getByTestId("setting-install-control");
    await row.scrollIntoViewIfNeeded();
    await row.click();
    const body = page.getByTestId("install-guide-body");
    await expect(body).toHaveAttribute("data-platform", "desktop");
    await expect(page.getByTestId("install-guide-steps")).toContainText("address bar");
    await expectNoSeriousA11yViolations(page);
  });
});

test("hidden when the app already runs installed (standalone)", async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) =>
      q.includes("display-mode: standalone")
        ? ({ ...real(q), matches: true, media: q } as MediaQueryList)
        : real(q);
  });
  await page.goto("/");
  await expect(page.getByTestId("launcher-link-about")).toBeVisible();
  await expect(page.getByTestId("launcher-install")).toHaveCount(0);
  await page.goto("/settings");
  await expect(page.getByTestId("settings-section-H")).toBeVisible();
  await expect(page.getByTestId("setting-install")).toHaveCount(0);
});
