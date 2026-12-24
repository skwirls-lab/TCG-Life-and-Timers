"use client";
/**
 * The clock on a seat tile (T2.3 / T2.4), in the player's frame. One of:
 *
 * - the seat's clock: ▶ and large while it runs, smaller for everyone else (TMR-041/042); a tap
 *   shows remaining and used time large for 2 s (TMR-011)
 * - during a response, on every other seat: "⚡ {name} 0:12 ⚡×2" (TMR-005/007), facing that player
 * - while blockers are being declared: the shared countdown
 * - clocks off with turn tracking: "▶ Turn N" on the active seat (TURN-001)
 *
 * Only the holder's clock ticks (useClock), plus the banner's small timer while a response runs.
 */
import { Pause, Play, TriangleAlert, Zap } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { TapButton } from "@/components/ui/TapButton";
import { formatClock, turnTimeUsed, type Game, type SeatId } from "@/engine";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useGameStore, useGameValue } from "@/state/gameStore";
import { useClock } from "@/state/useClock";
import { useBlockersUi } from "./blockersUi";
import { responseElapsed, type SeatTimerView } from "./model";
import { useTimerUi } from "./timerUi";
import { useTickNow } from "./useTickNow";

const PEEK_MS = 2000;

interface Props {
  index: number;
  seatId: SeatId;
  view: SeatTimerView;
  /** Time size while this seat's clock runs, and otherwise. */
  px: number;
  restPx: number;
  /** Room for the ▶ in front of the running time. */
  icon: boolean;
  /** Width it may take; decides which captions fit. */
  room: number;
  /** Height it may take. */
  height: number;
  /** Where the details of a tapped clock open. */
  peekTop: number;
}

export const SeatClock = memo(function SeatClock(p: Props) {
  const { index, seatId, view } = p;
  const bk = useBlockersUi(view.canAttack || view.inWindow);
  const [peek, setPeek] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  let content;
  if (!view.clocks) {
    content = view.isTurn && (
      <span
        data-testid={`seat-${index}-turn`}
        className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-black/60 px-3 text-sm font-bold"
      >
        <Play aria-hidden size={12} fill="currentColor" className="shrink-0" />
        {p.room < 88 ? (
          <>
            <span className="sr-only">{t("timer.turnChip", { n: view.turnNumber })}</span>
            <span aria-hidden>{view.turnNumber}</span>
          </>
        ) : (
          t("timer.turnChip", { n: view.turnNumber })
        )}
      </span>
    );
  } else if (view.depth > 0 && !view.isTop) {
    content = <ResponseBanner {...p} />;
  } else if (view.inWindow && view.depth === 0 && bk) {
    content = <bk.BlockersBanner index={index} px={p.restPx} room={p.room} height={p.height} />;
  } else {
    content = (
      <ClockChip
        {...p}
        onTap={() => {
          // TMR-011: tapping a clock never does anything destructive.
          setPeek(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setPeek(false), PEEK_MS);
        }}
      />
    );
  }
  if (!content) return null;
  return (
    <>
      <div
        data-testid={`seat-${index}-timerbar`}
        data-holding={view.holding || undefined}
        className="flex min-w-0 shrink-0 items-center justify-center text-white"
        style={{ maxWidth: Math.max(48, p.room) }}
      >
        {content}
      </div>
      {peek && <ClockPeek index={index} seatId={seatId} top={p.peekTop} />}
    </>
  );
});

/** TMR-041 holder border (⚡ accent for a responder); overtime flashes red (§9.5); warnings flash. */
export function ClockFrame({
  index,
  seatId,
  holding,
  responder,
}: {
  index: number;
  seatId: SeatId;
  holding: boolean;
  responder: boolean;
}) {
  const state = useGameValue((g) => g.timer.clocks[seatId]?.state ?? "normal");
  const flash = useTimerUi((s) => s.flashes[seatId]);
  const red = state === "overtime" || state === "flagged";
  if (!holding && !red && !flash) return null;
  return (
    <span
      key={flash?.nonce}
      aria-hidden
      data-testid={`seat-${index}-frame`}
      data-state={state}
      className={cn(
        "pointer-events-none absolute inset-0 rounded-tile ring-4 ring-inset",
        red ? "ring-danger" : flash ? "ring-warning" : responder ? "ring-respond" : "ring-timer",
        state === "overtime" && "timer-flash-loop",
        flash && "timer-flash",
      )}
    />
  );
}

/** Icons rather than ▶ and ⚡ as text: phones draw those as emoji, each with its own width. */
const iconCls = "timer-beat size-[0.52em] shrink-0 fill-current";

/** Rough width of a caption, px (11 px, bold capitals). */
const captionWidth = (s: string) => s.length * 7.4;

function ClockChip({
  index,
  seatId,
  view,
  px: holderPx,
  restPx,
  icon: iconFits,
  room,
  height,
  onTap,
}: Props & { onTap: () => void }) {
  const { holding, isTop: responder, paused, waiting } = view;
  const clock = useClock(seatId);
  const flash = useTimerUi((s) => s.flashes[seatId]);
  const showTurnTime = useGameValue((g) => g.timer.config.showTurnTime) && holding && view.isTurn;
  if (!clock) return null;
  const low =
    clock.state === "overtime" ||
    clock.state === "flagged" ||
    clock.state === "timedOut" ||
    (Number.isFinite(clock.remainingMs) && clock.remainingMs < 10_000 && !waiting);
  const caption =
    clock.state === "overtime"
      ? t("timer.overtime")
      : clock.state === "flagged"
        ? t("timer.flagged")
        : holding && paused
          ? t("timer.paused")
          : waiting
            ? t("timer.waiting")
            : responder
              ? t("timer.responding")
              : null;
  const label = caption ?? (view.isTurn ? t("timer.turnChip", { n: view.turnNumber }) : null);
  // The turn number is only worth a line where there is one to spare; it is always read out.
  const showLabel =
    !!label && captionWidth(label) <= room - 16 && (caption !== null || height >= 56);
  let px = holding ? holderPx : restPx;
  const lines = (showLabel ? 1 : 0) + (showTurnTime ? 1 : 0);
  // Captions share the height with the time.
  if (lines) px = Math.min(px, Math.max(15, Math.floor((height - 4 - lines * 13) / 0.8)));
  const icon = holding && iconFits;
  return (
    <TapButton
      data-testid={`seat-${index}-clock`}
      data-state={clock.state}
      data-holder={holding || undefined}
      data-running={clock.running || undefined}
      data-responder={responder || undefined}
      data-flash={flash?.kind}
      title={t("timer.chipHint")}
      onTap={onTap}
      className={cn(
        "pointer-events-auto relative flex min-w-11 shrink-0 flex-col items-center justify-center rounded-2xl leading-none",
        !iconFits ? "px-1" : "px-[9px]",
        holding ? "bg-black/70" : "bg-black/50",
        holding && !paused && "timer-holder",
        responder && "ring-2 ring-respond",
        holding && !responder && "ring-2 ring-timer",
        low && "text-danger ring-2 ring-danger",
        clock.state === "overtime" && "timer-overtime",
        flash && "timer-flash",
      )}
      style={{ height, maxWidth: room }}
      key={flash?.nonce}
    >
      {label && (
        <span
          className={cn(
            "max-w-full truncate text-[11px] font-bold uppercase leading-[13px] tracking-wide text-white/90",
            !showLabel && "sr-only",
          )}
        >
          {label}
        </span>
      )}
      <span
        className="flex items-center gap-[0.14em] whitespace-nowrap font-bold tabular"
        style={{ fontSize: px, lineHeight: 0.82 }}
      >
        {icon &&
          (paused ? (
            <Pause aria-hidden className={cn(iconCls, "text-timer")} />
          ) : responder ? (
            <Zap aria-hidden className={cn(iconCls, "text-respond")} />
          ) : (
            <Play aria-hidden className={cn(iconCls, "text-timer")} />
          ))}
        {/* A11Y-004: low time / overtime is not signalled by the red colour alone. */}
        {low && (
          <TriangleAlert
            data-testid={`seat-${index}-clock-low`}
            role="img"
            aria-label={t("timer.lowTime")}
            className="size-[0.6em] shrink-0"
          />
        )}
        <span data-testid={`seat-${index}-clock-time`}>{clock.display}</span>
      </span>
      {showTurnTime && <TurnTime seatId={seatId} short={room < 130} />}
    </TapButton>
  );
}

/** TMR-043: "This turn 1:23" under the active seat's time (ticks only while it holds). */
function TurnTime({ seatId, short }: { seatId: SeatId; short: boolean }) {
  const ms = useTicking((g, now) => turnTimeUsed(g, seatId, now));
  const time = formatClock(ms, { showTenths: false });
  return (
    <span
      data-testid={`turn-time-${seatId}`}
      className="whitespace-nowrap text-[11px] font-semibold leading-[13px] text-white/85 tabular"
    >
      {short ? time : t("timer.turnTime", { time })}
    </span>
  );
}

/** Re-computes `fn(game, now)` every 250 ms while the clocks run (tiny isolated components). */
function useTicking(fn: (g: Game, now: number) => number): number {
  const game = useGameStore((s) => s.session?.game);
  const now = useTickNow(game?.timer.status === "running");
  return game ? fn(game, now) : 0;
}

function ResponseBanner({ index, view, restPx: px, room, height }: Props) {
  const elapsed = useTicking((g, now) => responseElapsed(g, now));
  // Who is responding matters most, then how many responses there are.
  const named = room >= 104;
  const deep = view.depth > 1 && (room >= 150 || (!named && room >= 92));
  return (
    <div
      data-testid={`seat-${index}-banner`}
      role="status"
      className="flex min-w-0 shrink items-center gap-1 overflow-hidden rounded-2xl bg-black/75 px-2 font-semibold ring-2 ring-respond ring-inset"
      style={{ height: Math.min(38, height), maxWidth: room }}
      title={view.isTurn ? t("timer.resolveFirst") : undefined}
    >
      {/* With a badge ⚡×N there is no need for another ⚡ where room is short. */}
      {!(room < 150 && deep) && <Zap aria-hidden size={15} className="shrink-0 text-respond" />}
      <span
        data-testid={`seat-${index}-banner-name`}
        className={cn("min-w-0 truncate text-sm", !named && "sr-only")}
      >
        {t("timer.bannerName", { name: view.responderName })}
      </span>
      <span
        className="shrink-0 font-bold tabular"
        style={{ fontSize: Math.max(15, Math.min(22, px)) }}
      >
        {formatClock(elapsed, { showTenths: false })}
      </span>
      {view.depth > 1 && (
        <span
          data-testid={`seat-${index}-depth`}
          className={cn(
            "shrink-0 rounded-full bg-respond px-1.5 text-xs font-bold text-black",
            !deep && "sr-only",
          )}
        >
          {t("timer.depth", { n: view.depth })}
        </span>
      )}
    </div>
  );
}

function ClockPeek({ index, seatId, top }: { index: number; seatId: SeatId; top: number }) {
  const clock = useClock(seatId);
  if (!clock) return null;
  return (
    <div
      data-testid={`seat-${index}-clock-peek`}
      role="status"
      style={{ top }}
      className="pointer-events-none absolute left-1/2 z-10 flex w-max -translate-x-1/2 flex-col items-center rounded-2xl bg-black/90 px-5 py-2.5 text-white shadow-xl"
    >
      <span className="text-3xl font-bold tabular">
        {t("timer.peekRemaining", { time: clock.display })}
      </span>
      <span className="text-base tabular text-white/85">
        {t("timer.peekUsed", { time: formatClock(clock.usedMs, { showTenths: false }) })}
      </span>
    </div>
  );
}
