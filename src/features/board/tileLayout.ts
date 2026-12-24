/**
 * Where everything on a seat tile goes (LAY-007, LAY-008, TMR-042). Pure geometry, in px of the
 * player's own frame: the player sits at the bottom edge, whatever the tile's rotation.
 *
 *   ┌ name ─────────── clock ┐   top row: the name, and the clock where it fits beside it
 *   │  −      40       +     │   body: the number as large as the room allows, − and + beside it
 *   │ [▦]              [☠3]  │         damage grid and badges in the body's bottom corners …
 *   └ [══ PASS TURN ══] [⚔] ─┘   … or, on small tiles, beside the action bar at the player's edge
 *
 * There are a few places each part can go; `tileLayout` tries them and keeps the arrangement in
 * which the number, the clock, the damage values and the action bar are easiest to read and hit.
 * Every part has its own box and the boxes never overlap: tileLayout.test.ts checks that for every
 * table from 2 to 8 players on the phone sizes we support, and board-tile-layout.spec.ts measures
 * the same on the real board.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Centre and size of a − / + glyph. */
export interface GlyphSpot {
  cx: number;
  cy: number;
  size: number;
}

export interface GridShape {
  cols: number;
  rows: number;
  split: number;
}

export interface TileInput {
  /** Tile size as its player sees it. */
  w: number;
  h: number;
  /** Characters in the primary number ("40" = 2). */
  chars: number;
  /** "Big number" card layout: a smaller name row. */
  big: boolean;
  /**
   * Commander damage grid: the arrangements to choose from, best first (none: empty). `split`:
   * columns with a partner pair ("14 | 12").
   */
  grids: readonly GridShape[];
  /** How many badges there are to show. */
  badges: number;
  /** Clock text length, or 0 without a clock: 5 = "24:59", 7 = "1:04:59". */
  clockChars: number;
  /** The action bar's buttons: the least width they work in, and a comfortable one. */
  bar: { min: number; want: number } | null;
  /** One line under the number ("Base HP 28", "0: next hit loses"). */
  label: boolean;
  /** Where the center menu button cuts into the top row: [from, to]. */
  notch: readonly [number, number] | null;
}

export interface TileLayout {
  /** − left and + right; otherwise + at the top and − at the bottom. */
  wide: boolean;
  /** Height of the top row (name, first-player mark, clock). */
  topH: number;
  namePx: number;
  /** "top": the clock sits in the top row; "band": in its own line under the number. */
  clockAt: "top" | "band" | null;
  /** The clock's own line (band only). */
  band: Box | null;
  /** Width the clock (or the turn chip in the top row) may take. */
  clockRoom: number;
  /** Font size of the running clock, and of everyone else's. */
  clockPx: number;
  restPx: number;
  /** Whether the running clock has room for its ▶. */
  clockIcon: boolean;
  /** The number's box: its digits fill the height (line height INK). */
  number: Box;
  fontPx: number;
  label: Box | null;
  labelPx: number;
  minus: GlyphSpot;
  plus: GlyphSpot;
  /** The damage grid; without room for readable cells, one chip with the worst value instead. */
  grid: Box | null;
  /** Which of `grids` was used. */
  gridShape: number;
  cellPx: number;
  damageChip: Box | null;
  badges: Box | null;
  /** How many badges fit (the last one says "+2" when there are more). */
  badgeSlots: number;
  /** The action bar. */
  bar: Box | null;
  /** Very flat tiles: the bar is a block at the player's right instead of a strip. */
  barAtSide: boolean;
}

/** Height of bold digits per em, with a little air (the number's line height). */
export const INK = 0.76;
/** Width of a bold tabular digit per em. */
const DIGIT = 0.62;
/** The running clock's ▶ in front of the time, per em. */
const CLOCK_ICON_EM = 0.66;
/** Clock text: digits plus its colons (half width). */
const clockEm = (chars: number) => (chars > 5 ? 5 * DIGIT + 2 * 0.32 : 4 * DIGIT + 0.32);
/** Padding left and right of the running clock. */
export const CLOCK_PAD = 9;

export const TILE_PAD = 6;
/** The action bar's distance from the tile's edge (inside its highlight ring). */
export const BAR_INSET = 6;
/** Space between the action bar and its neighbours. */
export const BAR_GAP = 6;
/** Damage cells below this can't hold two readable digits. */
export const MIN_CELL = 17;
const CELLS = [28, 26, 24, 22, 20, 19, 18, MIN_CELL];
/** Width of the longest line under the number ("0: next hit loses", with its padding). */
const LABEL_EM = 11;
/** Small chips and badges in a line under the number. */
export const CHIP_H = 28;
const BADGE_W = 46;
const BADGE_ROW = 30;
/** What showing 0, 1, 2 or 3 badges is worth against the size of the number. */
const BADGE_WORTH = [0, 12, 24, 29];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Whether − and + sit left and right. Small tiles that are only a little taller than wide use left
 * and right too: name row and action bar take their height, so all tiles of a table read the same.
 */
export function isWideTile(w: number, h: number): boolean {
  return w >= h || (h < 240 && w >= 0.6 * h);
}

/** Usable stretches of the top row beside the center button. */
export function topSegments(w: number, notch: readonly [number, number] | null): number[] {
  if (!notch) return [w - 2 * TILE_PAD];
  const [from, to] = notch;
  const mid = (from + to) / 2;
  if (Math.abs(mid - w / 2) < w / 4) return [from - TILE_PAD, w - TILE_PAD - to];
  return [mid < w / 2 ? w - TILE_PAD - to : from - TILE_PAD];
}

export const gridBox = (cell: number, g: GridShape) => ({
  // A split column holds two values side by side.
  w: Math.ceil(g.cols * cell + g.split * cell * 1.1 + (g.cols - 1) * 2 + 8),
  h: g.rows * cell + (g.rows - 1) * 2 + 8,
});

/** One way to arrange a tile. */
interface Plan {
  /** side: under −; row: beside the action bar; line: chips under the number (corner on tall tiles). */
  gridAt: "none" | "side" | "row" | "chipRow" | "chipLine" | "corner";
  cell: number;
  shape: number;
  badgesAt: "none" | "side" | "row" | "line" | "corner";
  /** Rows of badges to keep free in the corner (side and corner). */
  badgeRows: number;
  clockAt: "none" | "top" | "band";
  topH: number;
  barAtSide: boolean;
}

export function tileLayout(input: TileInput): TileLayout {
  const { w, h } = input;
  const wide = isWideTile(w, h);
  let best: { score: number; layout: TileLayout } | null = null;
  for (const plan of plans(input, wide)) {
    const r = arrange(input, wide, plan);
    if (r && (!best || r.score > best.score + 0.01)) best = r;
  }
  // Tiles far below any phone we support: a plain number is still there.
  return (best ?? arrange({ ...input, grids: [], badges: 0, label: false }, wide, PLAIN(input)))!
    .layout;
}

const PLAIN = (i: TileInput): Plan => ({
  gridAt: "none",
  cell: 0,
  shape: 0,
  badgesAt: "none",
  badgeRows: 0,
  clockAt: i.clockChars ? "band" : "none",
  topH: 34,
  barAtSide: false,
});

function plans(i: TileInput, wide: boolean): Plan[] {
  const out: Plan[] = [];
  const roomy = i.h >= 300;
  const minTop = i.big ? 34 : i.h < 160 ? 38 : 42;
  const clocks: [Plan["clockAt"], number][] = i.clockChars
    ? [
        ...[42, 44, 46, 48, 50, 52, 56]
          .filter((t) => !i.big || t <= 42)
          .map((t): [Plan["clockAt"], number] => ["top", t]),
        ["band", roomy && !i.big ? 50 : minTop],
      ]
    : [["none", roomy && !i.big ? 52 : minTop]];
  const sides = i.bar && i.h < 160 && i.w >= 2.2 * i.h ? [false, true] : [false];
  type GridPlan = [Plan["gridAt"], cell: number, shape: number];
  type BadgePlan = [Plan["badgesAt"], rows: number];
  const cells = CELLS.filter((c) => c >= 22 || i.w < 300 || i.h < 300);
  const full = i.grids.flatMap((_, shape) =>
    cells.flatMap((c): GridPlan[] =>
      wide
        ? [
            ["side", c, shape],
            ["row", c, shape],
          ]
        : [["corner", c, shape]],
    ),
  );
  const chips: GridPlan[] = wide
    ? [
        ["chipRow", 0, 0],
        ["chipLine", 0, 0],
      ]
    : [["chipRow", 0, 0]];
  const grids: GridPlan[] = i.grids.length ? [...full, ...chips] : [["none", 0, 0]];
  const inCorner = (at: "side" | "corner") =>
    Array.from({ length: clamp(i.badges, 1, 3) }, (_, k): BadgePlan => [at, k + 1]);
  const badges: BadgePlan[] = !i.badges
    ? [["none", 0]]
    : wide
      ? [...inCorner("side"), ["row", 1], ["line", 1]]
      : inCorner("corner");
  for (const [clockAt, topH] of clocks)
    for (const barAtSide of sides)
      for (const [gridAt, cell, shape] of grids)
        for (const [badgesAt, badgeRows] of badges)
          out.push({ gridAt, cell, shape, badgesAt, badgeRows, clockAt, topH, barAtSide });
  return out;
}

function arrange(
  i: TileInput,
  wide: boolean,
  p: Plan,
): { score: number; layout: TileLayout } | null {
  const { w, h, notch } = i;
  const { topH } = p;
  const chars = Math.max(2, i.chars);
  const em = clockEm(i.clockChars);
  const grid = p.cell ? gridBox(p.cell, i.grids[p.shape]!) : null;
  const inRow = p.gridAt === "row" || p.gridAt === "chipRow";
  const chipLine = p.gridAt === "chipLine" || p.badgesAt === "line";
  // Chips at both ends of the clock's line leave no corner for anything bigger.
  if (chipLine && (p.gridAt === "side" || p.badgesAt === "side")) return null;

  // --- the row at the player's edge: [grid or chip] [buttons] [badges]
  const barH = i.bar ? Math.round(clamp(h * 0.2, h < 160 ? 44 : 48, 72)) : 0;
  const rowGrid = p.gridAt === "row" ? grid! : p.gridAt === "chipRow" ? { w: 44, h: 44 } : null;
  const rowBadges = p.badgesAt === "row";
  if (p.barAtSide && (rowGrid || rowBadges)) return null;
  if (rowGrid && (rowGrid.w > w - 2 * BAR_INSET || (barH && rowGrid.h > barH + 4))) return null;
  const rowH = p.barAtSide
    ? 0
    : Math.max(barH, rowGrid?.h ?? 0, rowBadges ? (barH ? barH : CHIP_H) : 0);
  const rowY = h - BAR_INSET - rowH;
  const sideW = p.barAtSide ? Math.round(clamp(i.bar!.want, 96, w * 0.45)) : 0;
  const bodyW = p.barAtSide ? w - sideW - BAR_INSET - BAR_GAP : w;
  const bodyBottom = rowH ? rowY - 4 : h - TILE_PAD - 3;

  let bar: Box | null = null;
  let rowBadgeW = 0;
  if (i.bar && p.barAtSide) {
    bar = { x: w - BAR_INSET - sideW, y: topH + 2, w: sideW, h: h - topH - 2 - BAR_INSET };
  } else {
    const left = BAR_INSET + (rowGrid ? rowGrid.w + BAR_GAP : 0);
    const free = w - BAR_INSET - left;
    if (rowBadges) {
      const cols = i.bar ? 1 : Math.floor((free + 2) / (BADGE_W + 2));
      if (cols < 1) return null;
      rowBadgeW = Math.min(cols, i.badges) * (BADGE_W + 2) - 2;
    }
    const barW = free - (rowBadgeW ? rowBadgeW + BAR_GAP : 0);
    if (i.bar) {
      // Neighbours may take room from the buttons, but only down to their least width.
      if (barW < i.bar.min && (inRow || rowBadges)) return null;
      bar = { x: left, y: rowY, w: barW, h: rowH };
    }
  }

  // --- the body
  const bodyH = bodyBottom - topH;
  const sideGrid = p.gridAt === "side" || p.gridAt === "corner" ? grid : null;
  const sideBadges = p.badgesAt === "side" || p.badgesAt === "corner";
  // In the corners: under the − and the +, which make room.
  const badgesH = sideBadges ? p.badgeRows * BADGE_ROW : 0;
  const under = wide ? Math.max(sideGrid?.h ?? 0, badgesH) : 0;
  const comfortable = clamp(
    Math.min(bodyH * (wide ? 0.28 : 0.13), bodyW * 0.15),
    wide ? 18 : 22,
    48,
  );
  const glyph = Math.floor(Math.min(comfortable, under ? bodyH - under - 5 : 48));
  if (glyph < 18) return null;
  // More rows of badges only where the + keeps its size.
  if (wide && p.badgeRows > 1 && badgesH > bodyH - 5 - comfortable) return null;
  if (sideGrid && !wide && sideGrid.w > bodyW / 2 - glyph / 2 - TILE_PAD - 4) return null;
  const column = wide
    ? TILE_PAD + Math.max(glyph, sideGrid?.w ?? 0, sideBadges ? BADGE_W : 0) + 4
    : bodyW * 0.05;
  const midW = bodyW - 2 * column;

  const cornered = wide && !!(sideGrid || sideBadges);
  const labelRoom = cornered ? midW : bodyW - 2 * TILE_PAD;
  const labelPx = i.label
    ? Math.round(clamp(Math.min(h * 0.065, labelRoom / LABEL_EM), 11, 20))
    : 0;
  const labelH = i.label ? Math.ceil(labelPx * 1.5) + 2 : 0;
  // Tall tiles: + in a row above the number; − (with the corners beside it) in one below.
  const plusRow = wide ? 0 : glyph + 6;
  const minusRow = wide ? 0 : Math.max(glyph + 6, sideGrid?.h ?? 0, badgesH) + 4;
  const stackH = bodyH - labelH - plusRow - minusRow - (wide ? 4 : 2);

  // --- number and clock share what is left
  const line = chipLine ? CHIP_H + 2 : 0;
  const fontFor = (bandH: number) => Math.min((stackH - bandH) / INK, midW / (DIGIT * chars), 420);
  const segments = topSegments(w, notch);
  // The name keeps room for a handful of letters next to a clock.
  const whole = Math.min(...segments);
  const beside = segments.length === 1 ? whole - clamp(whole * 0.4, 56, 110) : whole;
  let clockPx = 0;
  let clockIcon = true;
  let bandH = line;
  if (p.clockAt === "top") {
    const room = beside;
    // Without room for the ▶ the frame around the time still says whose clock runs.
    const withIcon = (room - CLOCK_PAD * 2) / (em + CLOCK_ICON_EM);
    clockIcon = withIcon >= Math.min(topH * 0.76, 26);
    clockPx = Math.min(topH * 0.76, clockIcon ? withIcon : (room - 8) / em);
  } else if (p.clockAt === "band") {
    const lineW = chipLine ? bodyW - 2 * (TILE_PAD + CHIP_H + 4) : midW;
    const fits = Math.min(96, (lineW - 8) / em);
    for (let c = 16; c <= fits; c++) {
      const b = Math.max(line, Math.ceil(c * 1.05) + (c >= 34 ? 20 : 8));
      if (clockPx && value(fontFor(b), c) <= value(fontFor(bandH), clockPx)) continue;
      clockPx = c;
      clockIcon = c * (em + CLOCK_ICON_EM) + CLOCK_PAD * 2 <= lineW;
      bandH = b;
    }
  }
  if (i.clockChars && clockPx < 14) return null;
  let fontPx = Math.floor(fontFor(bandH));
  // TMR-042: a number that is a hair too big for the clock beside it gives that hair up.
  const thrice = Math.floor(clockPx) * 3;
  if (clockPx && fontPx > thrice && thrice >= fontPx * 0.9) fontPx = thrice;
  if (fontPx < 16) return null;

  // --- place it
  const numH = Math.ceil(fontPx * INK);
  const top = topH + plusRow;
  const bottom = bodyBottom - minusRow;
  const free = Math.max(0, bottom - top - numH - labelH - bandH);
  const numY = top + free / 2;
  const number: Box = { x: column, y: numY, w: midW, h: numH };
  const label: Box | null = labelH
    ? { x: (bodyW - labelRoom) / 2, y: numY + numH, w: labelRoom, h: labelH }
    : null;
  const lineY = bottom - bandH;

  let minus: GlyphSpot;
  let plus: GlyphSpot;
  if (wide) {
    // Beside the middle of the number, or above what sits in the corners.
    const below = Math.max(under, line ? bandH : 0);
    const cy = Math.min(numY + numH / 2, bodyBottom - below - glyph / 2 - 3);
    const cx = Math.max(TILE_PAD + 4 + glyph / 2, TILE_PAD + (sideGrid?.w ?? 0) / 2);
    minus = { cx, cy, size: glyph };
    plus = { cx: bodyW - cx, cy, size: glyph };
  } else {
    plus = { cx: bodyW / 2, cy: topH + plusRow / 2, size: glyph };
    minus = { cx: bodyW / 2, cy: bodyBottom - (minusRow - 4) / 2, size: glyph };
  }

  // --- badges
  let badges: Box | null = null;
  let badgeSlots = 0;
  const chipFree =
    p.clockAt !== "band"
      ? 0
      : clockIcon
        ? clockPx * (em + CLOCK_ICON_EM) + CLOCK_PAD * 2
        : clockPx * em + 8;
  const chipW = Math.floor(clamp((bodyW - chipFree) / 2 - TILE_PAD - 4, CHIP_H, 48));
  // The clock's line runs between the chips, or between what sits in the corners.
  const bandX = chipLine ? TILE_PAD + chipW + 4 : cornered ? column : TILE_PAD;
  if (sideBadges) {
    // Whole columns beside the digits (or, with the clock below the number, in the side column) or beside the − (tall).
    const digits = fontPx * DIGIT * chars;
    const room = wide
      ? (bandH ? column : (bodyW - digits) / 2) - TILE_PAD - 4
      : bodyW / 2 - glyph / 2 - TILE_PAD - 4;
    const cols = Math.floor((room + 2) / (BADGE_W + 2));
    if (cols < 1) return null;
    const boxH = wide ? bodyBottom - (plus.cy + glyph / 2 + 3) : minusRow - 4;
    const rows = Math.max(1, Math.floor(boxH / BADGE_ROW));
    const need = Math.min(cols, Math.ceil(i.badges / rows));
    const bw = need * (BADGE_W + 2) - 2;
    badges = {
      x: bodyW - TILE_PAD - bw,
      y: bodyBottom - rows * BADGE_ROW,
      w: bw,
      h: rows * BADGE_ROW,
    };
    badgeSlots = need * rows;
  } else if (rowBadges) {
    badges = { x: w - BAR_INSET - rowBadgeW, y: rowY, w: rowBadgeW, h: rowH };
    badgeSlots = Math.floor((rowBadgeW + 2) / (BADGE_W + 2)) * (rowH >= 2 * BADGE_ROW ? 2 : 1);
  } else if (p.badgesAt === "line") {
    badges = { x: bodyW - TILE_PAD - chipW, y: lineY + (bandH - CHIP_H) / 2, w: chipW, h: CHIP_H };
    badgeSlots = 1;
  }

  const damageChip: Box | null =
    p.gridAt === "chipRow"
      ? { x: BAR_INSET, y: rowY + (rowH - 44) / 2, w: 44, h: 44 }
      : p.gridAt === "chipLine"
        ? { x: TILE_PAD, y: lineY + (bandH - CHIP_H) / 2, w: chipW, h: CHIP_H }
        : null;
  const gridRect: Box | null = !grid
    ? null
    : p.gridAt === "row"
      ? { x: BAR_INSET, y: rowY + (rowH - grid.h) / 2, w: grid.w, h: grid.h }
      : { x: TILE_PAD, y: bodyBottom - grid.h, w: grid.w, h: grid.h };

  const short = bar ? Math.max(0, i.bar!.want - bar.w) : 0;
  const score =
    value(fontPx, clockPx) +
    (grid ? 26 + p.cell * 0.8 - p.shape * 6 : 0) +
    // Badges in full where possible, rather than folded into "+2"; the third isn't worth a visibly
    // smaller number.
    BADGE_WORTH[Math.min(badgeSlots, i.badges, 3)]! +
    // Buttons narrower than a comfortable thumb target cost a lot; wider ones help a little.
    (bar ? Math.min(bar.w, 260) * 0.05 - short * (p.barAtSide ? 0.2 : 0.9) : 0) -
    (p.barAtSide ? 12 : 0);

  return {
    score,
    layout: {
      wide,
      topH,
      namePx: i.big ? 12 : h >= 300 ? 17 : w < 180 ? 13 : 15,
      clockAt: p.clockAt === "none" ? null : p.clockAt,
      band:
        p.clockAt === "band"
          ? {
              x: bandX,
              y: lineY,
              w: bodyW - 2 * bandX,
              h: bandH,
            }
          : null,
      clockRoom: p.clockAt === "band" ? bodyW - 2 * bandX : beside,
      clockPx: Math.floor(clockPx),
      restPx: Math.floor(Math.max(Math.min(clockPx, 17), clockPx * 0.72)),
      clockIcon,
      number,
      fontPx,
      label,
      labelPx,
      minus,
      plus,
      grid: gridRect,
      gridShape: p.shape,
      cellPx: p.cell,
      damageChip,
      badges,
      badgeSlots,
      bar,
      barAtSide: p.barAtSide,
    },
  };
}

/**
 * How readable a number and a clock are together. Past three times the clock's size a bigger
 * number adds little (TMR-042), and past 200 px it is big enough.
 */
function value(fontPx: number, clockPx: number): number {
  const f = Math.min(fontPx, 200) + Math.max(0, fontPx - 200) * 0.3;
  if (!clockPx) return f * 1.4;
  const c = Math.min(clockPx, f / 2.6, 60);
  return Math.min(f, clockPx * 3) + f * 0.3 + c * 2;
}
