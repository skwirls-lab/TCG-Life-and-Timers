// @req LAY-007 @req LAY-008 @req LAY-010 @req TMR-042 @req CMD-002 @req LIFE-002
import { describe, expect, it } from "vitest";
import { getLayout, layoutVariants, miniGrid, seatFrameSize } from "@/engine/layout";
import { barNeeds } from "@/features/timer/SeatActions";
import { compactGrid } from "./boardHelpers";
import { centerCover, seatNotch } from "./notch";
import { BAR_INSET, MIN_CELL, isWideTile, tileLayout, topSegments, type Box } from "./tileLayout";

const GAP = 3;
const PHONES = [
  [375, 553], // iPhone SE in Safari
  [390, 664], // iPhone 14 in Safari
  [360, 740],
  [393, 852], // installed on an iPhone 15
  [412, 915],
  [844, 390], // turned sideways
] as const;

const PASS = barNeeds(["pass"])!;
const PASS_ATTACK = barNeeds(["pass", "attack"])!;
const TWO = barNeeds(["return", "respond"])!;

interface Tile {
  name: string;
  w: number;
  h: number;
  notch: [number, number] | null;
  grids: { cols: number; rows: number; split: number }[];
}

/** Every seat of every table (2–8 players, all layouts) on every phone. */
function tiles(match: boolean): Tile[] {
  const out: Tile[] = [];
  for (const [vw, vh] of PHONES)
    for (let n = 2; n <= 8; n++)
      for (const v of layoutVariants(n)) {
        const viewport = { w: vw, h: vh };
        const layout = getLayout({ players: n, viewport, variantId: v.id });
        const r = layout.toolbar.rect;
        const cover = centerCover((r.x + r.w / 2) * vw, (r.y + r.h / 2) * vh, match);
        for (const s of layout.seats) {
          const f = seatFrameSize(s, viewport);
          const spatial = miniGrid(layout, s.index);
          const shapes = n === 5 || n === 7 ? [spatial, compactGrid(n, s.index)] : [spatial];
          out.push({
            name: `${vw}×${vh} ${n}p ${v.id} seat ${s.index}`,
            w: f.w - 2 * GAP,
            h: f.h - 2 * GAP,
            notch: seatNotch(
              {
                left: s.rect.x * vw + GAP,
                top: s.rect.y * vh + GAP,
                right: (s.rect.x + s.rect.w) * vw - GAP,
                bottom: (s.rect.y + s.rect.h) * vh - GAP,
              },
              s.rotation,
              cover,
            ),
            grids: shapes.map((g) => ({ cols: g.cols, rows: g.rows, split: 0 })),
          });
        }
      }
  return out;
}

const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.6 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.6;

type Input = Parameters<typeof tileLayout>[0];

function parts(i: Input) {
  const l = tileLayout(i);
  const chars = Math.max(2, i.chars);
  const inkW = l.fontPx * 0.62 * chars;
  const glyph = (g: { cx: number; cy: number; size: number }): Box => ({
    // The strokes of − and + leave a margin in their box.
    x: g.cx - g.size * 0.4,
    y: g.cy - g.size * 0.4,
    w: g.size * 0.8,
    h: g.size * 0.8,
  });
  const boxes: Record<string, Box> = {
    top: { x: 0, y: 0, w: i.w, h: l.topH },
    number: {
      x: l.number.x + (l.number.w - inkW) / 2,
      y: l.number.y,
      w: inkW,
      h: l.number.h,
    },
    minus: glyph(l.minus),
    plus: glyph(l.plus),
  };
  for (const k of ["band", "label", "grid", "damageChip", "badges", "bar"] as const)
    if (l[k]) boxes[k] = l[k];
  // The clock is centred in its line; with its ▶ when there is room for that.
  if (l.band) {
    const em = (i.clockChars > 5 ? 3.74 : 2.8) + (l.clockIcon ? 0.66 : 0);
    const w = l.clockPx * em + (l.clockIcon ? 18 : 8);
    if (w > l.band.w + 1.5) throw new Error(`clock ${w} wider than its line ${l.band.w}`);
    boxes.band = { ...l.band, x: l.band.x + (l.band.w - w) / 2, w };
  }
  return { l, boxes };
}

function check(name: string, i: Input) {
  const { l, boxes } = parts(i);
  const keys = Object.keys(boxes);
  for (const k of keys) {
    const b = boxes[k]!;
    const inside = b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= i.w + 0.5 && b.y + b.h <= i.h + 0.5;
    if (!inside) throw new Error(`${name}: ${k} leaves the tile ${JSON.stringify(b)}`);
    for (const o of keys) {
      if (o <= k || !overlap(b, boxes[o]!)) continue;
      throw new Error(
        `${name}: ${k} and ${o} overlap ${JSON.stringify([b, boxes[o]])} ${JSON.stringify(i)}`,
      );
    }
  }
  return l;
}

const base = {
  chars: 2,
  big: false,
  badges: 1,
  clockChars: 5,
  bar: PASS,
  label: false,
} satisfies Partial<Input>;

describe("tileLayout", () => {
  for (const match of [false, true])
    it(`nothing overlaps for 2–8 players on any phone${match ? ", with a round clock" : ""}`, () => {
      for (const t of tiles(match))
        for (const clockChars of [0, 5, 7])
          for (const bar of [null, PASS, PASS_ATTACK, TWO])
            for (const badges of [0, 1, 3])
              check(t.name, { ...t, ...base, clockChars, bar, badges });
    }, 30_000); // every phone × seat × clock × bar: a second here, several with coverage on CI

  it("nothing overlaps with 3 and 4 digits, partners, a limit line or the big-number layout", () => {
    for (const t of tiles(false)) {
      for (const chars of [1, 3, 4, 5]) check(t.name, { ...t, ...base, chars });
      check(t.name, { ...t, ...base, grids: t.grids.map((g) => ({ ...g, split: 1 })) });
      check(t.name, { ...t, ...base, grids: [], label: true });
      check(t.name, { ...t, ...base, grids: [], badges: 0, big: true, bar: null, clockChars: 0 });
      check(t.name, { ...t, ...base, grids: [], badges: 0, big: true });
    }
  });

  it("PASS is a wide bar along the player's edge", () => {
    for (const t of tiles(false)) {
      const l = tileLayout({ ...t, ...base });
      const bar = l.bar!;
      expect(bar.h, t.name).toBeGreaterThanOrEqual(44);
      expect(bar.w, t.name).toBeGreaterThanOrEqual(PASS.min);
      expect(bar.y + bar.h, t.name).toBeCloseTo(t.h - BAR_INSET, 5);
    }
  });

  it("the clock can be read, and the number is at least as big as the old board's", () => {
    for (const t of tiles(false)) {
      const l = tileLayout({ ...t, ...base });
      expect(l.clockPx, t.name).toBeGreaterThanOrEqual(16);
      expect(l.fontPx, t.name).toBeGreaterThanOrEqual(40);
    }
    // 4 players on an iPhone in Safari: 81 px with a clock and 95 px without before.
    const four = tiles(false).find((t) => t.name.startsWith("390×664 4p"))!;
    expect(tileLayout({ ...four, ...base }).fontPx).toBeGreaterThan(100);
    expect(
      tileLayout({ ...four, ...base, clockChars: 0, bar: null, badges: 0 }).fontPx,
    ).toBeGreaterThan(145);
  });

  // @req TMR-042
  it("the running clock is at least a third of the number at tables of 2 to 4", () => {
    for (const t of tiles(false)) {
      if (!/ [234]p /.test(t.name) || t.notch === null) continue;
      const l = tileLayout({ ...t, ...base });
      // Where the name row is too short for a bigger clock, it still has a readable size.
      expect(l.clockPx * 3 >= l.fontPx || l.clockPx >= 26, t.name).toBe(true);
    }
    for (const size of ["390×664", "393×852", "412×915"]) {
      const four = tiles(false).find((t) => t.name.startsWith(`${size} 4p`))!;
      const l = tileLayout({ ...four, ...base });
      expect(l.clockPx * 3, size).toBeGreaterThanOrEqual(l.fontPx);
    }
  });

  // @req TOK-001 @req LIFE-002
  it("two badges both show at a table of 4 without clocks, and cost the number little", () => {
    for (const t of tiles(false)) {
      if (!/ 4p /.test(t.name)) continue;
      const free = { ...t, ...base, clockChars: 0, bar: null };
      const two = tileLayout({ ...free, badges: 2 });
      expect(two.badgeSlots, t.name).toBeGreaterThanOrEqual(2);
      expect(two.fontPx, t.name).toBeGreaterThan(tileLayout({ ...free, badges: 1 }).fontPx * 0.9);
      // Nor does a third one shrink it, with or without a clock.
      const px = (badges: number, clock: boolean) =>
        tileLayout({ ...(clock ? { ...t, ...base } : free), badges }).fontPx;
      for (const clock of [false, true])
        expect(px(3, clock), t.name).toBeGreaterThan(px(2, clock) * 0.9);
    }
  });

  it("damage cells hold two readable digits, or give way to one chip", () => {
    for (const t of tiles(false))
      for (const clockChars of [0, 5]) {
        const l = tileLayout({ ...t, ...base, clockChars, bar: clockChars ? PASS : null });
        expect(!!l.grid !== !!l.damageChip, t.name).toBe(true);
        if (l.grid) expect(l.cellPx, t.name).toBeGreaterThanOrEqual(MIN_CELL);
        // Without clocks everybody sees the full grid, up to 6 players.
        if (!clockChars && / [2-6]p (faceOff|topPair|sides|sidesBottom) /.test(t.name))
          expect(l.grid, t.name).not.toBeNull();
      }
  });

  it("small, nearly square tiles keep − left and + right like the rest of the table", () => {
    expect(isWideTile(326, 189)).toBe(true);
    expect(isWideTile(160, 189)).toBe(true);
    expect(isWideTile(132, 182)).toBe(true);
    expect(isWideTile(189, 326)).toBe(false);
    expect(isWideTile(387, 420)).toBe(false);
  });
});

describe("topSegments", () => {
  it("is the row beside the center button", () => {
    expect(topSegments(200, null)).toEqual([188]);
    expect(topSegments(200, [66, 134])).toEqual([60, 60]);
    expect(topSegments(200, [0, 31])).toEqual([163]);
    expect(topSegments(200, [169, 200])).toEqual([163]);
  });
});

describe("compactGrid", () => {
  it("puts 4 opponents in two rows, clockwise from the player's left", () => {
    const g = compactGrid(5, 3);
    expect([g.cols, g.rows]).toEqual([2, 2]);
    expect(g.cells).toEqual([
      { index: 4, col: 0, row: 1 },
      { index: 0, col: 0, row: 0 },
      { index: 1, col: 1, row: 0 },
      { index: 2, col: 1, row: 1 },
    ]);
  });
  it("keeps 'me' at the bottom when there is room", () => {
    const g = compactGrid(7, 0);
    expect([g.cols, g.rows]).toEqual([4, 2]);
    expect(g.cells.find((c) => c.index === 0)).toEqual({ index: 0, col: 1, row: 1 });
    expect(new Set(g.cells.map((c) => `${c.col},${c.row}`)).size).toBe(7);
  });
});
