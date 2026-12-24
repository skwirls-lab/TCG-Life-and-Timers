/**
 * Paints the result card on a canvas: portrait 1080×1350, always dark, in the winner's colour.
 * Everything is drawn here (text, shapes, the brand mark), so nothing has to load.
 */
import { BRAND_ACCENT, BRAND_CARD, BRAND_INK } from "@/components/brand/AppMark";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/share";
import type { CardData, CardPlayer } from "./model";

export const CARD_W = 1080;
export const CARD_H = 1350;
const PAD = 76;
const INNER = CARD_W - 2 * PAD;
const FG = "#f5f6f8";
const MUTED = "#a9b0bd";

type Ctx = CanvasRenderingContext2D;

/** The biggest size (down to `min`) at which the text fits; shortened with "…" when none does. */
export function fitText(
  text: string,
  width: number,
  sizes: { max: number; min: number },
  measure: (text: string, size: number) => number,
): { text: string; size: number } {
  const wide = measure(text, sizes.max);
  if (wide <= width) return { text, size: sizes.max };
  const size = Math.max(sizes.min, Math.floor((sizes.max * width) / wide));
  if (measure(text, size) <= width) return { text, size };
  let cut = text;
  while (cut.length > 1 && measure(`${cut}…`, size) > width) cut = cut.slice(0, -1);
  return { text: `${cut.trimEnd()}…`, size };
}

/** Row height and type sizes of the player list, for two to eight players. */
export function rowLayout(count: number, height: number) {
  const row = Math.min(132, Math.floor(height / Math.max(1, count)));
  const name = Math.round(Math.min(46, row * 0.4));
  return {
    row,
    name,
    deck: Math.round(Math.max(23, Math.min(30, name * 0.66))),
    value: Math.round(row * 0.5),
  };
}

export function drawCard(ctx: Ctx, card: CardData, font: string): void {
  const set = (size: number, weight = 400) => (ctx.font = `${weight} ${size}px ${font}`);
  const measureAt = (weight: number) => (text: string, size: number) => {
    set(size, weight);
    return ctx.measureText(text).width;
  };
  const write = (
    text: string,
    x: number,
    y: number,
    o: { size: number; weight?: number; color?: string; align?: CanvasTextAlign },
  ) => {
    set(o.size, o.weight);
    ctx.fillStyle = o.color ?? FG;
    ctx.textAlign = o.align ?? "left";
    ctx.fillText(text, x, y);
  };
  const tint = card.tint ?? BRAND_ACCENT;
  ctx.textBaseline = "alphabetic";

  // Background: ink with a glow in the winner's colour from the top.
  ctx.fillStyle = BRAND_INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const glow = ctx.createRadialGradient(CARD_W * 0.2, 0, 0, CARD_W * 0.2, 0, CARD_H * 0.8);
  glow.addColorStop(0, withAlpha(tint, 0.5));
  glow.addColorStop(0.5, withAlpha(tint, 0.14));
  glow.addColorStop(1, withAlpha(tint, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Top line: the mark and the name; the game type on the right.
  drawMark(ctx, PAD, 64, 76);
  write(t("app.name"), PAD + 96, 116, { size: 42, weight: 700 });
  const type = fitText(card.gameType, 440, { max: 36, min: 26 }, measureAt(600));
  write(type.text, CARD_W - PAD, 114, {
    size: type.size,
    weight: 600,
    color: MUTED,
    align: "right",
  });

  // Who won.
  write(card.label.toLocaleUpperCase(), PAD, 262, { size: 34, weight: 700, color: tint });
  const head = fitText(card.headline, INNER, { max: 124, min: 60 }, measureAt(800));
  write(head.text, PAD, 262 + 26 + head.size * 0.86, { size: head.size, weight: 800 });
  let y = 262 + 26 + head.size * 0.86;
  if (card.subline) {
    const sub = fitText(card.subline, INNER, { max: 44, min: 30 }, measureAt(500));
    y += 66;
    write(sub.text, PAD, y, { size: sub.size, weight: 500, color: MUTED });
  }

  // Everybody, in finishing order.
  const top = Math.max(y + 56, 500);
  const bottom = CARD_H - 226;
  const layout = rowLayout(card.players.length, bottom - top);
  // With few players the list stays compact and sits in the middle of its space.
  const start = top + (bottom - top - layout.row * card.players.length) / 2;
  card.players.forEach((p, i) =>
    drawPlayer(p, start + i * layout.row, layout, { ctx, write, measureAt }),
  );

  // How long, how many turns, when; then where it comes from.
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fillRect(PAD, CARD_H - 192, INNER, 2);
  const facts = fitText(card.facts.join("  ·  "), INNER, { max: 36, min: 26 }, measureAt(500));
  write(facts.text, PAD, CARD_H - 128, { size: facts.size, weight: 500 });
  write(t("share.site"), PAD, CARD_H - 70, { size: 36, weight: 700, color: BRAND_ACCENT });
  write(t("app.tagline"), CARD_W - PAD, CARD_H - 72, { size: 28, color: MUTED, align: "right" });
}

function drawPlayer(
  p: CardPlayer,
  y: number,
  layout: ReturnType<typeof rowLayout>,
  {
    ctx,
    write,
    measureAt,
  }: {
    ctx: Ctx;
    write: (
      text: string,
      x: number,
      y: number,
      o: { size: number; weight?: number; color?: string; align?: CanvasTextAlign },
    ) => void;
    measureAt: (weight: number) => (text: string, size: number) => number;
  },
) {
  const { row } = layout;
  const gap = Math.max(6, row * 0.1);
  const h = row - gap;
  roundRect(ctx, PAD, y, INNER, h, 24);
  ctx.fillStyle = p.winner ? withAlpha(p.color, 0.22) : "rgba(255,255,255,0.06)";
  ctx.fill();
  roundRect(ctx, PAD, y, 14, h, 7);
  ctx.fillStyle = p.color;
  ctx.fill();

  ctx.globalAlpha = p.out ? 0.62 : 1;
  const mid = y + h / 2;
  let left = PAD + 44;
  if (p.winner) {
    drawTrophy(ctx, left, mid - layout.name * 0.55, layout.name * 1.1);
    left += layout.name * 1.1 + 18;
  }
  let room = PAD + INNER - 32 - left;
  if (p.value !== null) {
    const value = String(p.value).replace("-", "−");
    write(value, PAD + INNER - 32, mid + layout.value * 0.35, {
      size: layout.value,
      weight: 700,
      align: "right",
    });
    room -= measureAt(700)(value, layout.value) + 24;
  }
  const name = fitText(
    p.name,
    room,
    { max: layout.name, min: layout.name * 0.75 },
    measureAt(p.winner ? 700 : 600),
  );
  const nameY = p.deck ? mid - layout.name * 0.06 : mid + name.size * 0.35;
  write(name.text, left, nameY, { size: name.size, weight: p.winner ? 700 : 600 });
  if (p.deck) {
    const deck = fitText(p.deck, room, { max: layout.deck, min: layout.deck }, measureAt(400));
    write(deck.text, left, mid + layout.deck * 1.12, { size: deck.size, color: MUTED });
  }
  ctx.globalAlpha = 1;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** `#rrggbb` with an opacity; any other colour is used as it is. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  return `rgba(${m
    .slice(1)
    .map((x) => parseInt(x, 16))
    .join(",")},${alpha})`;
}

/** The brand mark (src/components/brand/AppMark.tsx, the same 64-unit geometry). */
function drawMark(ctx: Ctx, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  const card = (cx: number, cy: number, degrees: number, rx: number, ry: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.translate(-cx, -cy);
    roundRect(ctx, rx, ry, 22, 31, 4);
  };
  ctx.beginPath();
  ctx.arc(32, 32, 30, 0, Math.PI * 2);
  ctx.fillStyle = BRAND_INK;
  ctx.fill();
  ctx.strokeStyle = BRAND_ACCENT;
  ctx.lineWidth = 3;
  ctx.stroke();
  card(24, 31.5, -14, 13, 16);
  ctx.fillStyle = BRAND_ACCENT;
  ctx.fill();
  ctx.restore();
  card(38, 30.5, 10, 27, 15);
  ctx.fillStyle = BRAND_CARD;
  ctx.fill();
  ctx.strokeStyle = BRAND_INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(38, 30.5, 7.5, 0, Math.PI * 2);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(38, 30.5);
  ctx.arc(38, 30.5, 7.5, -Math.PI / 2, 0);
  ctx.closePath();
  ctx.fillStyle = BRAND_INK;
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

/** The trophy of the icon set the app uses (lucide, ISC licence). */
const TROPHY = [
  "M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2",
  "M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2",
  "M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3",
  "M4 22h16",
  "M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z",
  "M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3",
];

function drawTrophy(ctx: Ctx, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const d of TROPHY) ctx.stroke(new Path2D(d));
  ctx.restore();
}

/** The card as a PNG file. */
export async function renderCard(card: CardData, name: string): Promise<File> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  drawCard(ctx, card, getComputedStyle(document.body).fontFamily || "sans-serif");
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("no image");
  return new File([blob], name, { type: "image/png" });
}
