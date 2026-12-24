/**
 * Pages the service worker stores at install time (PWA-002, ARCH-001). Every static route belongs
 * here: src/lib/pwa/pages.test.ts compares this list with src/app. Left out on purpose:
 * `/p/[code]` (a shared game type needs the network) and the dev-only pages.
 */
export const PRECACHED_PAGES = [
  "/",
  "/setup",
  "/play",
  "/history",
  "/profiles",
  "/tools",
  "/tools/mana",
  "/tools/counters",
  "/settings",
  "/builder",
  "/builder/edit",
  "/images",
  "/account",
  "/pro",
  "/feedback",
  "/about",
  "/whats-new",
  "/privacy",
  "/terms",
  "/~offline",
] as const;
