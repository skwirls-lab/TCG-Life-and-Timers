"use client";
/**
 * The table as the phone sees it: which numbered seat sits where, with a bar on the side its
 * player looks from. Tapping a seat goes to its row.
 */
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { layoutVariantsFor } from "@/features/settings/layoutVariants";
import { cn } from "@/lib/ui/cn";
import type { SetupSeat } from "./setupModel";

/** Every seat stays a comfortable target, however many share the picture. */
const MIN_TILE = 44;
/** Space around a tile (px, both sides together). */
const GAP = 3;
const WIDTH = 2 * (MIN_TILE + GAP);

const EDGE: Record<number, string> = {
  0: "inset-x-1/4 bottom-1 h-0.5",
  180: "inset-x-1/4 top-1 h-0.5",
  90: "inset-y-1/4 left-1 w-0.5",
  270: "inset-y-1/4 right-1 w-0.5",
};

export function TableMap({
  layoutId,
  seats,
  active,
  onSeat,
}: {
  layoutId: string;
  seats: readonly SetupSeat[];
  active: number | null;
  onSeat: (index: number) => void;
}) {
  const variants = layoutVariantsFor(seats.length);
  const variant = variants.find((v) => v.id === layoutId) ?? variants[0];
  if (!variant) return null;
  const size = (min: number, of: number) => Math.max(of, Math.ceil((MIN_TILE + GAP) / min));
  const rects = variant.seats.map((s) => s.rect);
  const height = size(Math.min(...rects.map((r) => r.h)), WIDTH);
  const width = size(Math.min(...rects.map((r) => r.w)), WIDTH);
  return (
    <div
      role="group"
      aria-label={t("shell.setup.map.label")}
      data-testid="setup-map"
      className="relative shrink-0 rounded-xl bg-surface-2 ring-2 ring-surface-3"
      style={{ width, height }}
    >
      {variant.seats.map((place, i) => {
        const seat = seats[i]!;
        const name = seat.name.trim() || t("shell.setup.seat.placeholder", { n: i + 1 });
        const { x, y, w, h } = place.rect;
        return (
          <button
            key={seat.key}
            type="button"
            aria-label={t("shell.setup.map.seat", { n: i + 1, name })}
            aria-current={active === i ? "true" : undefined}
            data-testid={`setup-map-${i}`}
            onClick={() => onSeat(i)}
            className={cn(
              "absolute flex items-center justify-center rounded-lg text-lg font-bold text-black",
              "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-accent",
              active === i && "ring-2 ring-fg",
            )}
            style={{
              left: `calc(${x * 100}% + ${GAP / 2}px)`,
              top: `calc(${y * 100}% + ${GAP / 2}px)`,
              width: `calc(${w * 100}% - ${GAP}px)`,
              height: `calc(${h * 100}% - ${GAP}px)`,
              background: seat.color,
            }}
          >
            {i + 1}
            <span
              aria-hidden
              className={cn("absolute rounded-full bg-black/60", EDGE[place.rotation])}
            />
          </button>
        );
      })}
    </div>
  );
}
