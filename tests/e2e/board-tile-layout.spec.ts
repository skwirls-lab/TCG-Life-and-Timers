// @req LAY-007 @req LAY-008 @req LAY-010 @req TMR-003 @req TMR-005 @req TMR-042 @req CMD-002 @req INP-009
/**
 * What tileLayout.test.ts checks as numbers, measured on the real board: with clocks on, nothing on
 * a tile overlaps anything else, for 2–8 players on the phones people use; labels stay readable and
 * PASS is the biggest control.
 */
import { expect, test, type Page } from "@playwright/test";

const SIZES = [
  { width: 375, height: 553 },
  { width: 390, height: 664 },
  { width: 393, height: 852 },
  { width: 412, height: 915 },
];
const NAMES = "Conner,Josh,JP,Bethany,Alexander,Mo,Priya,Sam";

/** Measures every tile in the page; returns the problems found. */
function measure(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    interface R {
      l: number;
      t: number;
      r: number;
      b: number;
    }
    const rect = (el: Element): R => {
      const b = el.getBoundingClientRect();
      return { l: b.left, t: b.top, r: b.right, b: b.bottom };
    };
    const hit = (a: R, b: R) =>
      Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;
    const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const center = rect(q("center-menu")!);
    const seats = window.__tcg!.getState().session!.game.seats;
    seats.forEach((seat, i) => {
      const tile = rect(q(`seat-${i}`)!);
      const parts = new Map<string, R>();
      const ids = [
        "value",
        "clock",
        "banner",
        "blockers",
        "pass",
        "attack",
        "respond",
        "passback",
        "return",
        "declared",
        "cmdgrid",
        "badges",
        "glyph-plus",
        "glyph-minus",
        "limit",
        "out",
      ];
      for (const id of ids) {
        const el = q(`seat-${i}-${id}`);
        if (el) parts.set(id, rect(el));
      }
      // The name's touch area is taller than its pill: measure the pill.
      parts.set("name", rect(q(`seat-${i}-name`)!.firstElementChild!));
      const who = `${seats.length}p ${innerWidth}×${innerHeight} seat ${i}`;
      const list = [...parts];
      list.forEach(([a, ra], k) => {
        if (ra.l < tile.l - 1 || ra.t < tile.t - 1 || ra.r > tile.r + 1 || ra.b > tile.b + 1)
          problems.push(`${who}: ${a} leaves the tile`);
        if (hit(ra, center)) problems.push(`${who}: ${a} is under the menu button`);
        for (const [b, rb] of list.slice(k + 1))
          if (hit(ra, rb)) problems.push(`${who}: ${a} overlaps ${b}`);
      });
      const area = (id: string) => {
        const r = parts.get(id);
        return r ? (r.r - r.l) * (r.b - r.t) : 0;
      };
      if (parts.has("pass") && area("pass") <= 1.3 * area("attack"))
        problems.push(`${who}: PASS isn't the biggest button`);
      for (const id of ["pass", "respond", "attack", "declared", "return", "passback"]) {
        const el = q(`seat-${i}-${id}`);
        if (!el) continue;
        const r = parts.get(id)!;
        // 44 px, give or take rounding: WebKit measures turned boxes a hair smaller.
        if (Math.min(r.r - r.l, r.b - r.t) < 43.9) problems.push(`${who}: ${id} is under 44 px`);
      }
      // No visible text below 11 px, and none cut off inside its button.
      for (const el of q(`seat-${i}`)!.querySelectorAll<HTMLElement>("span, button, p")) {
        const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!text || el.closest(".sr-only") || el.closest("[aria-hidden]")?.closest(".sr-only"))
          continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px < 11) problems.push(`${who}: "${el.textContent}" is ${px} px`);
        const btn = el.closest("button");
        if (btn && !btn.dataset.testid?.endsWith("-name") && !el.className.includes("truncate")) {
          if (el !== btn && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
            problems.push(`${who}: "${el.textContent}" is cut off`);
          const rb = rect(btn);
          const re = rect(el);
          // Across the line a font's box is taller than its letters.
          const sideways =
            q(`seat-${i}`)!.dataset.rotation! === "90" ||
            q(`seat-${i}`)!.dataset.rotation! === "270";
          const [dx, dy] = sideways ? [px * 0.25, 1] : [1, px * 0.25];
          if (re.l < rb.l - dx || re.r > rb.r + dx || re.t < rb.t - dy || re.b > rb.b + dy)
            problems.push(`${who}: "${el.textContent}" leaves its button`);
        }
      }
      void seat;
    });
    return problems;
  });
}

/**
 * The board uses the phone's own font. "system" is whatever this machine has; "wide" is a font with
 * digits about a tenth wider than an iPhone's, as some Android phones let people choose.
 */
const FONTS = { system: null, wide: '"DejaVu Sans"' } as const;

for (const [font, family] of Object.entries(FONTS))
  for (const size of SIZES) {
    test(`clock boards for 2–8 players at ${size.width}×${size.height}, ${font} font: nothing overlaps`, async ({
      page,
    }, info) => {
      if (family)
        await page.addInitScript((value) => {
          document.addEventListener("readystatechange", () =>
            document.documentElement.style.setProperty("--font-sans", value),
          );
        }, family);
      test.skip(
        !["pixel7", "webkit-iphone"].includes(info.project.name),
        "sets its own viewport: once per engine",
      );
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      for (let n = 2; n <= 8; n++) {
        await page.goto(
          `/play?quick=mtg.commander&players=${n}&seed=7&names=${NAMES.split(",").slice(0, n).join()}` +
            "&s.hideSystemBars=0&t.mode=bank&t.bankMs=1500000&t.blockersWindow=1",
        );
        await expect(page.getByTestId("seat-0-value")).toHaveText("40");
        const all: string[] = [];
        const step = async (label: string, ...actions: object[]) => {
          await page.evaluate((list) => {
            for (const a of list) window.__tcg!.dispatch(a as never);
          }, actions);
          await page.waitForTimeout(60);
          all.push(...(await measure(page)).map((p) => `[${label}] ${p}`));
        };
        const s = await page.evaluate(() => {
          const g = window.__tcg!.getState().session!.game;
          const a = g.seats.findIndex((x) => x.id === g.turn.activeSeat);
          return g.seats.map((_, k) => g.seats[(a + k) % g.seats.length]!.id);
        });
        const damage = (to: string, from: string, delta: number) => ({
          type: "CMD_DAMAGE_ADD",
          targetSeatId: to,
          sourceSeatId: from,
          sourceIndex: 0,
          delta,
        });
        await step("waiting");
        await step(
          "running",
          { type: "START_GAME" },
          damage(s[0]!, s[1]!, 12),
          damage(s[1]!, s[0]!, 17),
          { type: "COUNTER_ADD", counterId: "mtg.poison", seatId: s[1], delta: 3 },
          { type: "TOKEN_GIVE", counterId: "mtg.monarch", seatId: s[1] },
          { type: "TOKEN_GIVE", counterId: "mtg.initiative", seatId: s[0] },
        );
        await page.getByTestId(/^seat-\d-attack$/).waitFor();
        all.push(...(await measure(page)).map((p) => `[attack] ${p}`));
        await step("respond", { type: "TIMER_RESPOND", seatId: s[1] });
        await step("respond ×2", { type: "TIMER_RESPOND", seatId: s[0] });
        await step(
          "blockers",
          { type: "TIMER_RETURN_TO_ACTIVE" },
          { type: "TIMER_BLOCKERS_START" },
        );
        if (n > 2) await step("out", { type: "CONCEDE", seatId: s[1] });
        expect(all, `${n} players`).toEqual([]);
      }
    });
  }
