"use client";
/**
 * The rotated per-seat menu (PRD §8.2, SEAT-001/002/004/005): Player / Counters / Damage / Clock
 * tabs, in a Sheet turned toward the seat's player. Name, tabs and close share one row, and
 * messages get a line of their own below, so everything on a tab is in view and in reach.
 * The board opens it when a seat's name pill (or a badge / mini-grid) is tapped and passes the
 * seat's layout rotation; a per-seat override (LAY-004) wins over it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Sheet, SnackbarDock, Tabs } from "@/components/ui";
import { counterValue, primaryCounter, type Game, type Rotation } from "@/engine";
import { CommanderTab } from "@/features/commander/CommanderTab";
import { matrixCounter } from "@/features/commander/damage";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import { useGameStore } from "@/state/gameStore";
import { CountersTab } from "./CountersTab";
import { PlayerTab } from "./PlayerTab";
import { SeatTimerTab, seatTimerTabVisible } from "./SeatTimerTab";

export type SeatMenuTab = "player" | "counters" | "commander" | "timer";

export interface SeatMenuProps {
  seatId: string;
  open: boolean;
  onClose: () => void;
  /** Which tab is showing (the clocks only stop for some of them). */
  onTab?: (tab: SeatMenuTab) => void;
  initialTab?: SeatMenuTab;
  /** counter to highlight when opened from a badge (LIFE-003) */
  focusCounterId?: string;
  /** the seat's layout rotation (from the board's layout engine); default 0 */
  rotation?: Rotation;
}

/** Tabs available for a game (commander tab only with a commander-damage counter). */
export function seatMenuTabs(game: Game): SeatMenuTab[] {
  const tabs: SeatMenuTab[] = ["player", "counters"];
  if (matrixCounter(game)) tabs.push("commander");
  if (seatTimerTabVisible(game)) tabs.push("timer");
  return tabs;
}

const TAB_LABEL = {
  player: "seat.tab.player",
  counters: "seat.tab.counters",
  commander: "seat.tab.commander",
  timer: "seat.tab.timer",
} as const;

export function SeatMenu({
  seatId,
  open,
  onClose,
  onTab,
  initialTab,
  focusCounterId,
  rotation = 0,
}: SeatMenuProps) {
  const game = useGameStore((s) => s.session?.game);
  const [picked, setPicked] = useState<SeatMenuTab>(
    initialTab ?? (focusCounterId ? "counters" : "player"),
  );
  // Stable close handler: the Sheet re-runs its focus effect when onClose changes identity.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const close = useCallback(() => closeRef.current(), []);
  const seat = game?.seats.find((s) => s.id === seatId);
  if (!open || !game || !seat) return null;
  const effective = seat.rotationOverride ?? rotation;
  const tabs = seatMenuTabs(game);
  const tab = tabs.includes(picked) ? picked : "player";
  const primary = primaryCounter(game.preset);
  return (
    <Sheet
      open={open}
      onClose={close}
      rotation={effective}
      title={t("seat.menu.title", { name: seat.name })}
      testId="seat-menu"
      large
      header={
        <>
          <h2 className="order-1 flex min-w-0 flex-1 items-baseline gap-2 font-bold">
            <span className="min-w-0 truncate text-lg">{seat.name}</span>
            <span
              className="shrink-0 text-lg tabular text-fg-muted"
              aria-label={`${primary.name} ${counterValue(game, primary.id, seatId)}`}
            >
              {counterValue(game, primary.id, seatId)}
            </span>
          </h2>
          {/* Upright panels are narrower: the tabs get a line of their own there. */}
          <div className="order-1 shrink-0 @max-[27rem]:order-3 @max-[27rem]:-ml-2 @max-[27rem]:basis-full">
            <Tabs<SeatMenuTab>
              compact
              label={t("seat.menu.tabs")}
              value={tab}
              onChange={(v) => {
                setPicked(v);
                onTab?.(v);
              }}
              testId="seat-menu-tab"
              tabs={tabs.map((v) => ({ value: v, label: t(TAB_LABEL[v]) }))}
            />
          </div>
        </>
      }
      footer={<SnackbarDock />}
    >
      <div
        role="tabpanel"
        aria-label={t(TAB_LABEL[tab])}
        data-testid={`seat-menu-panel-${tab}`}
        className="h-full"
      >
        {tab === "player" && <PlayerTab game={game} seat={seat} rotation={effective} />}
        {tab === "counters" && (
          <CountersTab game={game} seatId={seatId} focusCounterId={focusCounterId} />
        )}
        {tab === "commander" && (
          <CommanderTab game={game} seatId={seatId} width={contentWidth(effective)} />
        )}
        {tab === "timer" && <SeatTimerTab seatId={seatId} />}
      </div>
    </Sheet>
  );
}

/** Width of the panel's content (it runs along the screen's height for seats at the sides). */
function contentWidth(rotation: Rotation): number {
  const along = rotation === 90 || rotation === 270 ? window.innerHeight : window.innerWidth;
  return Math.min(along - 12, 704) - 24;
}
