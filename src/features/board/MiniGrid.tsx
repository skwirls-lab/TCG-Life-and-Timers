"use client";
/**
 * CMD-002 on-tile commander-damage mini-grid and CMD-006 quick commander-damage grid.
 * Cells are placed spatially like the board as seen by the tile's player (`miniGrid` from the
 * layout engine); each cell is tinted with the source seat's art/colour when colorizeMiniGrids.
 */
import { Swords } from "lucide-react";
import { digitScale } from "./digitScale";
import { Fragment, memo, useMemo, type CSSProperties } from "react";
import { ArtBackground } from "@/features/art/ArtBackground";
import { artToCss } from "@/features/backgrounds/gradients";
import { isImageArt } from "@/lib/art/resolve";
import type { MiniGrid as MiniGridPlacement } from "@/engine/layout";
import { TapButton } from "@/components/ui/TapButton";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useSeat } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { thresholdFor } from "@/engine/thresholds";
import { cellLevel, matrixCounter } from "@/features/commander/damage";
import { damageSummary, worstDamage, type DamageSummary } from "./boardHelpers";
import type { Box } from "./tileLayout";
import type { SeatLook } from "./useSeatLooks";

export interface GridProps {
  index: number;
  seatId: string;
  grid: MiniGridPlacement;
  looks: SeatLook[];
}

export function useDamage(seatId: string): Map<string, DamageSummary> {
  const key = useSeat(seatId, (_s, g) => JSON.stringify(damageSummary(g, seatId)));
  return useMemo(() => {
    const list = key ? (JSON.parse(key) as DamageSummary[]) : [];
    return new Map(list.map((d) => [d.sourceSeatId, d]));
  }, [key]);
}

export function cellBackground(look: SeatLook | undefined, colorize: boolean): CSSProperties {
  if (!colorize || !look) return { background: "var(--color-surface-3)" };
  // Images paint in a CellArt layer (resolved like the tile); this is the colour/gradient base.
  return artToCss(isImageArt(look.art) ? undefined : look.art, look.color);
}

/** Image art of the source seat inside a tinted cell (uploads/offline copies resolve too). */
export const CellArt = memo(function CellArt({
  look,
  colorize,
}: {
  look: SeatLook | undefined;
  colorize: boolean;
}) {
  const art = look?.art;
  if (!colorize || !look || !isImageArt(art)) return null;
  // Mini cells never zoom; keep the focal point only.
  const flat = art.focal ? { ...art, focal: { ...art.focal, zoom: 1 } } : art;
  return <ArtBackground art={flat} fallbackColor={look.color} className="absolute inset-0" />;
});

/**
 * Text per commander in a mini-grid cell: one entry, or one per partner (CMD-003) when any of
 * them has damage. Empty when there is nothing to show.
 */
export function cellValues(d: DamageSummary | undefined): string[] {
  if (!d) return [];
  if (d.values.length > 1) return d.values.some((v) => v > 0) ? d.values.map(String) : [];
  const v = d.values[0] ?? 0;
  return v > 0 ? [String(v)] : [];
}

export function gridStyle(grid: MiniGridPlacement, auto = false): CSSProperties {
  return {
    // Split partner cells grow to fit both values ("14 | 12"), so columns size to content.
    gridTemplateColumns: `repeat(${grid.cols}, ${auto ? "auto" : "1fr"})`,
    gridTemplateRows: `repeat(${grid.rows}, 1fr)`,
  };
}

/** Shared look of a value cell: the source's colour, brighter once there is damage. */
function CellShade({ value, limit }: { value: number; limit: number | null }) {
  const level = cellLevel(value, limit);
  return (
    <span
      aria-hidden
      className={cn(
        "absolute inset-0 rounded-[inherit]",
        value > 0 ? "bg-black/35" : "bg-black/55",
        level === "warning" && "ring-2 ring-inset ring-warning",
        level === "lethal" && "bg-danger/80",
      )}
    />
  );
}

/** The commander-damage limit of a seat (21), or null when it is off. */
function useDamageLimit(seatId: string): number | null {
  return (
    useSeat(seatId, (_s, g) => {
      const def = matrixCounter(g);
      return def ? (thresholdFor(g, def, seatId)?.value ?? null) : null;
    }) ?? null
  );
}

/** Read-only damage grid on the tile (CMD-002); tapping it opens the commander damage panel. */
export function TileMiniGrid({
  index,
  seatId,
  grid,
  looks,
  cellPx,
  box,
  onOpen,
}: GridProps & { cellPx: number; box: Box; onOpen: () => void }) {
  const damage = useDamage(seatId);
  const limit = useDamageLimit(seatId);
  const colorize = useSetting("colorizeMiniGrids");
  const cell = `${cellPx}px`;
  // Two digits have to fit a cell; never below 11 px.
  const fontPx = Math.max(11, Math.round(cellPx * 0.6 * digitScale()));
  return (
    <TapButton
      data-testid={`seat-${index}-cmdgrid`}
      onTap={onOpen}
      className={cn(
        "pointer-events-auto absolute grid content-center justify-center gap-0.5 rounded-xl bg-black/45 p-1",
        // At least a 44 px target, however small the grid.
        "before:absolute before:left-0 before:bottom-0 before:h-full before:min-h-11 before:w-full before:min-w-11",
        "focus-visible:outline-2 focus-visible:outline-white",
      )}
      style={{ ...gridStyle(grid, true), left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <span className="sr-only">{t("board.cmd.open")}</span>
      {grid.cells.map((c) => {
        const look = looks[c.index];
        const d = look ? damage.get(look.id) : undefined;
        const self = look?.id === seatId;
        const values = cellValues(d);
        const split = values.length > 1;
        return (
          <span
            key={c.index}
            data-testid={`seat-${index}-cmd-${c.index}`}
            data-value={d ? d.values.reduce((a, b) => a + b, 0) : 0}
            data-split={split || undefined}
            className="relative flex items-center justify-center overflow-hidden rounded-[0.3rem] font-bold leading-none tabular tracking-tight text-white"
            style={{
              ...cellBackground(look, colorize),
              gridColumn: c.col + 1,
              gridRow: c.row + 1,
              fontSize: fontPx,
              // A-2: cells widen to show their values in full (partner "14 | 12", 3 digits).
              minWidth: cell,
              height: cell,
            }}
          >
            <CellArt look={look} colorize={colorize} />
            <CellShade value={Math.max(0, ...(d?.values ?? []))} limit={limit} />
            {split ? (
              <span className="relative flex items-center gap-[0.12em] px-[0.08em] [text-shadow:0_1px_2px_#000]">
                {values.map((v, k) => (
                  <Fragment key={k}>
                    {k > 0 && <span aria-hidden className="h-[0.9em] w-px bg-white/70" />}
                    <span
                      data-testid={`seat-${index}-cmd-${c.index}-v${k}`}
                      className="whitespace-nowrap"
                    >
                      {v}
                    </span>
                  </Fragment>
                ))}
              </span>
            ) : (
              <span
                data-testid={`seat-${index}-cmd-${c.index}-v0`}
                className={cn(
                  "relative whitespace-nowrap [text-shadow:0_1px_2px_#000]",
                  self && values.length === 0 && "tracking-tighter opacity-80",
                )}
              >
                {self && values.length === 0 ? t("board.cmd.me") : (values[0] ?? "")}
              </span>
            )}
          </span>
        );
      })}
    </TapButton>
  );
}

/**
 * Tiles too small for a readable grid: the worst damage from one commander, in the source's
 * colour. Tapping it opens the commander damage panel with everybody.
 */
export function DamageChip({
  index,
  seatId,
  looks,
  box,
  onOpen,
}: Pick<GridProps, "index" | "seatId" | "looks"> & { box: Box; onOpen: () => void }) {
  const worst = useSeat(seatId, (_s, g) => worstDamage(g, seatId)) ?? { source: -1, value: 0 };
  const limit = useDamageLimit(seatId);
  const look = looks[worst.source];
  return (
    <TapButton
      data-testid={`seat-${index}-cmdgrid`}
      data-chip="1"
      aria-label={
        look ? t("board.cmd.worst", { name: look.name, value: worst.value }) : t("board.cmd.open")
      }
      onTap={onOpen}
      className="pointer-events-auto absolute flex items-center justify-center overflow-visible rounded-2xl text-white before:absolute before:-inset-2 focus-visible:outline-2 focus-visible:outline-white"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <span
        className="relative flex size-full items-center justify-center overflow-hidden rounded-[inherit] font-bold tabular"
        style={look ? { background: look.color } : undefined}
      >
        <CellShade value={worst.value} limit={limit} />
        <span className="relative [text-shadow:0_1px_2px_#000]">
          {worst.value > 0 ? (
            <span className="text-[1.05rem] leading-none">{worst.value}</span>
          ) : (
            <Swords aria-hidden size={Math.min(20, box.h * 0.6)} className="opacity-85" />
          )}
        </span>
      </span>
    </TapButton>
  );
}
