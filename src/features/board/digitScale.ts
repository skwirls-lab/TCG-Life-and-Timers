/**
 * The board uses the phone's own font, and tileLayout sizes numbers and clocks for digits about as
 * wide as San Francisco's or Inter's. Phones can be set to a wider font: this measures a clock once
 * and gives the factor that keeps its digits inside the boxes the layout made for them.
 */

/** Width of "24:59", bold, in em: what tileLayout counts on (Inter; San Francisco is no wider). */
export const REFERENCE_EM = 2.92;
const SAMPLE = "24:59";

/** 1 for ordinary and narrow fonts; smaller for wide ones, but never tiny. */
export function scaleForWidth(em: number): number {
  return em > REFERENCE_EM ? Math.max(0.75, REFERENCE_EM / em) : 1;
}

let cached: { font: string; scale: number } | null = null;

export function digitScale(): number {
  if (typeof document === "undefined" || typeof CanvasRenderingContext2D === "undefined") return 1;
  const font = getComputedStyle(document.documentElement).fontFamily;
  if (cached?.font === font) return cached.scale;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return 1;
  context.font = `700 100px ${font}`;
  cached = { font, scale: scaleForWidth(context.measureText(SAMPLE).width / 100) };
  return cached.scale;
}
