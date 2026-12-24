"use client";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";

export interface PipLayout {
  rows: number;
  cols: number;
  /** Pip diameter, px. */
  d: number;
  gap: number;
}

/**
 * §10.5 pips display (FFTCG damage): `n` slots in one or two rows, as large as fit `w`×`h`
 * (px, in the player's frame). Two rows win when they give bigger pips.
 */
export function pipLayout(n: number, w: number, h: number): PipLayout {
  const count = Math.max(1, Math.round(n));
  let best: PipLayout = { rows: 1, cols: count, d: 0, gap: 0 };
  for (const rows of count > 1 ? [1, 2] : [1]) {
    const cols = Math.ceil(count / rows);
    // gap = 30 % of a pip: cols·d + (cols−1)·0.3d ≤ w ; rows·d + (rows−1)·0.3d ≤ h
    const d = Math.floor(
      Math.max(4, Math.min(w / (cols + 0.3 * (cols - 1)), h / (rows + 0.3 * (rows - 1)), 72)),
    );
    if (d > best.d) best = { rows, cols, d, gap: Math.max(2, Math.round(d * 0.3)) };
  }
  return best;
}

/**
 * §10.5 pips display (`display: "pips"`, e.g. FFTCG damage): `max` slots that fill up, with the
 * count underneath. The whole group reads "Damage 3 of 7" to assistive tech.
 */
export function Pips({
  index,
  value,
  max,
  name,
  w,
  h,
  numberRef,
  valueText,
}: {
  index: number;
  value: number;
  max: number;
  name: string;
  w: number;
  h: number;
  numberRef: React.RefObject<HTMLSpanElement | null>;
  valueText: string;
}) {
  const countPx = Math.round(Math.max(14, Math.min(40, h * 0.2)));
  const pl = pipLayout(max, Math.max(16, w), Math.max(16, h - countPx * 1.3));
  const filled = Math.max(0, Math.min(max, value));
  return (
    <div
      role="img"
      aria-label={t("board.seat.pips", { name, value, max })}
      data-testid={`seat-${index}-pips`}
      data-value={value}
      data-max={max}
      className="flex flex-col items-center"
      style={{ gap: Math.round(countPx * 0.3) }}
    >
      <div
        aria-hidden
        className="grid justify-center"
        style={{
          gridTemplateColumns: `repeat(${pl.cols}, ${pl.d}px)`,
          gap: pl.gap,
        }}
      >
        {Array.from({ length: max }, (_, k) => (
          <span
            key={k}
            data-testid={`seat-${index}-pip-${k}`}
            data-filled={k < filled ? "1" : "0"}
            className={cn(
              "block rounded-full border-[3px] shadow",
              k < filled ? "border-white bg-white" : "border-white/70 bg-black/30",
            )}
            style={{ width: pl.d, height: pl.d }}
          />
        ))}
      </div>
      <span aria-hidden className="font-bold leading-none tabular" style={{ fontSize: countPx }}>
        <span ref={numberRef} data-testid={`seat-${index}-value`}>
          {valueText}
        </span>
        <span className="opacity-70">{` / ${max}`}</span>
      </span>
    </div>
  );
}
