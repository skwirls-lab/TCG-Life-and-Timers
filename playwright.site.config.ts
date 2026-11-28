import { defineConfig, devices } from "@playwright/test";

/**
 * The marketing site (`site/`), served as-is by the Firebase Hosting emulator under the `site`
 * target's headers (scripts/serve-hosting.ts --target site). `npm run test:site`; also the last
 * step of `npm run test:e2e`.
 */
const port = Number(process.env.SITE_PORT ?? 3185);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/site",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], browserName: "chromium" } },
    {
      name: "phone-light",
      use: {
        ...devices["iPhone 14"],
        browserName: "chromium",
        defaultBrowserType: "chromium",
        colorScheme: "light",
      },
    },
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `npm run start:site -- --port ${port} --host 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
