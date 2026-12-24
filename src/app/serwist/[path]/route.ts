import { createSerwistRoute } from "@serwist/turbopack";
import { spawnSync } from "node:child_process";
import { PRECACHED_PAGES } from "@/lib/pwa/pages";

const revision =
  spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).stdout?.trim() ||
  crypto.randomUUID();

export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute(
  {
    swSrc: "src/app/sw.ts",
    useNativeEsbuild: true,
    // The precache manifest globs the build's `static/` output. In a static export a custom
    // `distDir` (NEXT_DIST_DIR=out-test, next.config.ts) only names the export destination; the
    // build itself (and `static/`) is always in `.next`, so point Serwist there.
    nextConfig: { distDir: ".next" },
    // Every screen's HTML, so the whole app opens offline right after the first visit, and always
    // together with the chunks of the same build (a page cached on an earlier visit would point at
    // chunks the next update removes).
    additionalPrecacheEntries: PRECACHED_PAGES.map((url) => ({ url, revision })),
  },
);
