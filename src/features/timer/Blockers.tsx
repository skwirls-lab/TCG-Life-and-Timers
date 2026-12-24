"use client";
/**
 * Declare-blockers window on the seat tiles (lazy chunk; loaded only when the window is enabled
 * or open). Rendered inside each tile, so it faces that seat's player:
 * - Attack (attacker's tile, next to PASS TURN): stops their clock, starts the shared countdown.
 * - the countdown banner on every tile while the window counts ("Blockers 0:18"; at 0:00
 *   "Blockers time is up"), announced politely (role=status);
 * - Blockers declared (every tile while nobody responds): ends the window, the attacker's clock
 *   runs again.
 */
import { ShieldCheck, Swords } from "lucide-react";
import { blockersRemaining, formatClock } from "@/engine";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useGameStore } from "@/state/gameStore";
import { playTone } from "./actions";
import { ActionButton } from "./SeatActions";
import { useTickNow } from "./useTickNow";

function useBlockersLeft(): number | null {
  const timer = useGameStore((s) => s.session?.game.timer);
  const now = useTickNow(timer?.status === "running");
  return timer ? blockersRemaining({ timer }, Math.max(now, timer.runningSince ?? 0)) : null;
}

export function BlockersBanner({
  index,
  px,
  room,
  height,
}: {
  index: number;
  px: number;
  /** Width and height it may take. */
  room: number;
  height: number;
}) {
  const left = useBlockersLeft();
  if (left === null) return null;
  const up = left <= 0;
  const compact = room < 150;
  return (
    <div
      data-testid={`seat-${index}-blockers`}
      data-up={up || undefined}
      role="status"
      className={cn(
        "flex min-w-0 shrink items-center gap-1 overflow-hidden rounded-2xl bg-black/75 px-2 font-semibold ring-2 ring-inset",
        up ? "ring-danger text-danger" : "ring-warning",
      )}
      style={{ height: Math.min(38, height), maxWidth: room }}
    >
      {room >= 76 && <ShieldCheck aria-hidden size={16} className="shrink-0" />}
      {/* Short tiles: shield + time only (the time is what matters); the label is for SR too. */}
      <span className={cn("whitespace-nowrap text-sm", compact && !up && "sr-only")}>
        {up ? t(compact ? "timer.blockersUpShort" : "timer.blockersUp") : t("timer.blockers")}
      </span>
      {!up && (
        <span
          data-testid={`seat-${index}-blockers-time`}
          className="shrink-0 font-bold tabular"
          style={{ fontSize: Math.max(15, Math.min(22, px)) }}
        >
          {formatClock(left, { showTenths: false })}
        </span>
      )}
    </div>
  );
}

interface ButtonProps {
  index: number;
  box: { w: number; h: number };
}

export function AttackButton({ index, box }: ButtonProps) {
  const dispatch = useGameStore((s) => s.dispatch);
  return (
    <ActionButton
      testId={`seat-${index}-attack`}
      tone="warning"
      box={box}
      label={t("timer.attack")}
      hint={t("timer.attackHint")}
      icon={Swords}
      onTap={() => {
        dispatch({ type: "TIMER_BLOCKERS_START" });
        playTone("pass", "taps");
      }}
    />
  );
}

export function DeclaredButton({ index, box }: ButtonProps) {
  const dispatch = useGameStore((s) => s.dispatch);
  return (
    <ActionButton
      testId={`seat-${index}-declared`}
      tone="warning"
      box={box}
      label={t("timer.declared")}
      short={t("timer.declaredShort")}
      icon={ShieldCheck}
      onTap={() => dispatch({ type: "TIMER_BLOCKERS_END" })}
    />
  );
}
