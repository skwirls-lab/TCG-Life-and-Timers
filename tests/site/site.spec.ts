// Marketing site (site/), served by the Hosting emulator with the `site` target's headers
// (playwright.site.config.ts). No PRD requirement ID: the site is outside the app's PRD.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PAGES = ["/", "/privacy", "/terms"];
/** The one configurable app URL (site/config.js). */
const APP_URL = /const APP_URL = "([^"]+)"/.exec(
  readFileSync(join(process.cwd(), "site/config.js"), "utf8"),
)![1]!;

/** Console errors, page errors and CSP violations seen while `fn` runs. */
async function watchErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return errors;
}

for (const path of PAGES) {
  test(`${path} loads under the strict CSP with no console errors and clean axe`, async ({
    page,
  }) => {
    const errors = await watchErrors(page);
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const csp = res?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(res?.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res?.headers()["cache-control"]).toBe("no-cache");
    await expect(page.locator("h1")).toHaveCount(1);
    await page.waitForLoadState("load");
    // Lazy images below the fold: scroll through so they load (and would report errors).
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 400) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 30));
      }
    });
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);

    const axe = await new AxeBuilder({
      page: page as unknown as ConstructorParameters<typeof AxeBuilder>[0]["page"],
    })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target})`)).toEqual([]);
  });

  test(`${path}: every local link, image and asset resolves`, async ({ page, request }) => {
    await page.goto(path);
    const refs = await page.evaluate(() => {
      const out: string[] = [];
      for (const a of document.querySelectorAll<HTMLAnchorElement>("a[href]"))
        out.push(a.getAttribute("href")!);
      for (const el of document.querySelectorAll<HTMLImageElement>("img")) {
        out.push(el.getAttribute("src")!);
        for (const part of (el.getAttribute("srcset") ?? "").split(","))
          if (part.trim()) out.push(part.trim().split(/\s+/)[0]!);
      }
      for (const l of document.querySelectorAll<HTMLLinkElement>("link[href]"))
        out.push(l.getAttribute("href")!);
      for (const s of document.querySelectorAll<HTMLScriptElement>("script[src]"))
        out.push(s.getAttribute("src")!);
      for (const m of document.querySelectorAll<HTMLMetaElement>(
        'meta[property="og:image"], meta[name="twitter:image"]',
      ))
        out.push(new URL(m.content).pathname);
      return out;
    });
    expect(refs.length).toBeGreaterThan(5);
    for (const ref of new Set(refs)) {
      if (ref.startsWith("#")) {
        await expect(page.locator(ref), ref).toHaveCount(1);
        continue;
      }
      if (/^(?:https?:|mailto:)/.test(ref)) continue;
      const res = await request.get(ref);
      expect(res.status(), ref).toBe(200);
    }
  });
}

test("Open the app points at the configured app URL", async ({ page }) => {
  await page.goto("/");
  expect(APP_URL).toMatch(/^https:\/\/[^/]+$/);
  await expect(page.getByTestId("open-app")).toHaveAttribute("href", `${APP_URL}/`);
  await expect(page.getByTestId("open-app")).toHaveText("Open the app");
  const hrefs = await page
    .locator("a[data-app]")
    .evaluateAll((els) => els.map((a) => [a.getAttribute("data-app"), a.getAttribute("href")]));
  expect(hrefs.length).toBeGreaterThan(3);
  for (const [path, href] of hrefs) expect(href).toBe(`${APP_URL}${path}`);
  // The no-JavaScript fallback hrefs in the page sources match the configured URL too.
  for (const file of ["index.html", "privacy.html", "terms.html", "404.html"]) {
    const html = readFileSync(join(process.cwd(), "site", file), "utf8");
    for (const m of html.matchAll(/<a\b[^>]*\bdata-app="([^"]*)"[^>]*>/g)) {
      expect(m[0], file).toContain(`href="${APP_URL}${m[1]}"`);
    }
  }
  // The secondary hero button jumps to the install guide.
  await expect(page.getByRole("link", { name: "How to install" })).toHaveAttribute(
    "href",
    "#install",
  );
});

test("each section shows its own screenshot, and the Respond diagram renders", async ({ page }) => {
  await page.goto("/");
  const shots = await page.locator("main img").evaluateAll((imgs) =>
    imgs.map((el) => {
      const img = el as HTMLImageElement;
      return {
        src: img.getAttribute("src")!,
        alt: img.alt,
        section: img.closest("section")?.getAttribute("aria-labelledby") ?? "",
      };
    }),
  );
  // Hero, clock (respond + blockers), life, stats, presets.
  expect(shots.length).toBeGreaterThanOrEqual(6);
  expect(new Set(shots.map((s) => s.src)).size, "distinct files").toBe(shots.length);
  expect(new Set(shots.map((s) => s.alt)).size, "distinct alt text").toBe(shots.length);
  for (const s of shots) expect(s.alt.length, s.src).toBeGreaterThan(20);
  const bySection = Object.fromEntries(shots.map((s) => [s.section, s.src]));
  expect(bySection["hero-title"]).toContain("board");
  expect(bySection["life-title"]).toContain("counters");
  expect(bySection["profiles-title"]).toContain("stats");
  expect(bySection["presets-title"]).toContain("presets");
  expect(shots.filter((s) => s.section === "clock-title").map((s) => s.src)).toEqual([
    "/img/respond-1x.webp",
    "/img/blockers-1x.webp",
  ]);
  // Every screenshot actually decodes (scroll each lazy one into view first).
  for (const s of shots) {
    const img = page.locator(`main img[src="${s.src}"]`);
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: s.src })
      .toBeGreaterThan(0);
  }

  // The Respond / priority diagram: an accessible SVG with its three steps, drawn at a real size.
  const diagram = page.getByTestId("priority-diagram");
  const svg = diagram.getByRole("img", { name: "How Respond moves the clock" });
  await svg.scrollIntoViewIfNeeded();
  await expect(svg).toBeVisible();
  const box = (await svg.boundingBox())!;
  expect(box.width).toBeGreaterThan(250);
  expect(box.height).toBeGreaterThan(200);
  for (const step of ["Ana's turn", "Ben taps Respond", "Ben passes back"]) {
    await expect(diagram.locator("text", { hasText: step })).toBeVisible();
  }
  // Running clocks are filled with the accent (Ana) and the Respond colour (Ben).
  const fills = await diagram
    .locator(".pd-run rect, .pd-resp rect")
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).fill));
  expect(fills).toHaveLength(3);
  expect(new Set(fills).size).toBe(2);
});

test("the footer links the company name to its website", async ({ page }) => {
  for (const path of ["/", "/privacy", "/terms", "/nope"]) {
    await page.goto(path);
    const link = page.locator("footer").getByRole("link", { name: "Skwirls Ventures LLC" });
    await expect(link, path).toHaveAttribute("href", "https://www.skwirls.com/");
    await expect(link, path).toBeVisible();
  }
});

test("the install section has numbered steps for iPhone and Android", async ({ page }) => {
  await page.goto("/");
  const install = page.locator("#install");
  await expect(install.getByRole("heading", { name: "How to install" })).toBeVisible();
  const ios = install.getByRole("region", { name: "iPhone and iPad" });
  const android = install.getByRole("region", { name: "Android" });
  await expect(ios.locator("ol > li")).toHaveCount(4);
  await expect(ios).toContainText("Add to Home Screen");
  await expect(ios).toContainText("Safari");
  await expect(android.locator("ol > li")).toHaveCount(4);
  await expect(android).toContainText("Install app");
});

test("no horizontal scrolling down to 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
    // A phone with a wide system font (the page uses the phone's own font).
    const wide = await page.evaluate(() => {
      document.body.style.letterSpacing = "0.08em";
      return document.documentElement.scrollWidth - document.documentElement.clientWidth;
    });
    expect(wide, `${path}, wide font`).toBeLessThanOrEqual(0);
  }
});

test("unknown pages get the site's 404 page", async ({ page }) => {
  const res = await page.goto("/nope");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
