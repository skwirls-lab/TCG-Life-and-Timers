"use client";
/**
 * CMD-006 quick commander-damage mode (its own chunk: it is only loaded when somebody turns the
 * mode on): the whole tile becomes the grid of opponents.
 */
import { type CSSProperties } from "react";
import { useHold } from "@/lib/hooks/useHold";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useDispatch } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { tapFeedback } from "./feedback";
import { CellArt, cellBackground, gridStyle, useDamage, type GridProps } from "./MiniGrid";

interface CellButtonProps {
  testId: string;
  label: string;
  onAdd: (delta: number) => void;
  className?: string;
  style?: CSSProperties;
  children: React.ReactNode;
}

/** Tap = +1, hold = −1 (CMD-006). */
function CmdCellButton({ testId, label, onAdd, className, style, children }: CellButtonProps) {
  const delay = useSetting("holdDelayMs");
  const hold = useHold({ delay, onTap: () => onAdd(1), onHold: () => onAdd(-1) });
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      className={cn("relative flex min-h-12 min-w-12 items-center justify-center", className)}
      style={style}
      {...hold}
      onClick={(e) => {
        if (e.detail === 0) onAdd(1); // keyboard activation
      }}
    >
      {children}
    </button>
  );
}

/** CMD-006: the whole tile becomes an opponent grid. */
export function QuickCmdGrid({ index, seatId, grid, looks }: GridProps) {
  const damage = useDamage(seatId);
  const colorize = useSetting("colorizeMiniGrids");
  const dispatch = useDispatch();
  const add = (sourceSeatId: string, sourceIndex: number, delta: number) => {
    dispatch({ type: "CMD_DAMAGE_ADD", targetSeatId: seatId, sourceSeatId, sourceIndex, delta });
    tapFeedback();
  };
  return (
    <div
      className="pointer-events-auto grid size-full gap-1.5"
      style={gridStyle(grid)}
      data-testid={`seat-${index}-cmdquick`}
    >
      {grid.cells.map((c) => {
        const look = looks[c.index];
        if (!look) return null;
        const d = damage.get(look.id);
        const self = look.id === seatId;
        const values = d?.values ?? [0];
        const name = self ? t("board.cmd.me") : look.name;
        const pos: CSSProperties = { gridColumn: c.col + 1, gridRow: c.row + 1 };
        const label = (v: number, k: number) =>
          t("board.cmd.cellLabel", {
            source: values.length > 1 ? `${look.name} (${k + 1})` : look.name,
            value: v,
          });
        const inner = (v: number) => (
          <>
            <span aria-hidden className="absolute inset-0 bg-black/45" />
            <span className="relative flex flex-col items-center leading-none text-white [text-shadow:0_1px_3px_#000]">
              <span className="text-[min(18cqh,2.75rem)] font-bold tabular">{v}</span>
            </span>
          </>
        );
        return (
          <div
            key={c.index}
            className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl"
            style={{ ...cellBackground(look, colorize), ...pos }}
            data-testid={values.length > 1 ? `seat-${index}-cmd-${c.index}` : undefined}
          >
            <CellArt look={look} colorize={colorize} />
            <span className="pointer-events-none absolute inset-x-0 top-0 z-10 truncate bg-black/60 px-1 text-center text-[0.7rem] font-semibold leading-5 text-white">
              {name}
            </span>
            <div className="flex min-h-0 flex-1">
              {values.map((v, k) => (
                <CmdCellButton
                  key={k}
                  testId={
                    values.length > 1
                      ? `seat-${index}-cmd-${c.index}-${k}`
                      : `seat-${index}-cmd-${c.index}`
                  }
                  label={label(v, k)}
                  onAdd={(delta) => add(look.id, k, delta)}
                  className={cn("flex-1 pt-4", k > 0 && "border-l border-white/40")}
                >
                  {inner(v)}
                </CmdCellButton>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
