"use client";
/**
 * "Clock" in the game menu: turn a clock on with one tap (Casual, Fast, Round, or Custom in
 * Settings), and pause, start, change or turn off the one that is on. Mid-game the clock starts at
 * once from the player whose turn it is; life, counters and seats stay as they are (TMR-001/020).
 */
import { ChevronRight, Pause, Play, TimerOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Sheet } from "@/components/ui";
import { TapButton } from "@/components/ui/TapButton";
import { aliveSeats, tracksTurns, type Game, type SeatId } from "@/engine";
import { afterOverlayClose } from "@/features/settings/afterOverlayClose";
import { startClocks } from "@/features/timer/actions";
import { clockControlKind } from "@/features/timer/ClockToolbar";
import { shortDuration } from "@/features/timer/model";
import {
  QUICK_CLOCKS,
  clockChoice,
  quickClockPatch,
  type QuickClockId,
} from "@/features/timer/quickClocks";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/table";
import { cn } from "@/lib/ui/cn";
import { isInProgress, useGameStore } from "@/state/gameStore";
import { closeWithoutResume, keepClocksPaused } from "./centerMenu";

/** Games whose turn tracking a clock switched on: turning that clock off takes it back. */
const trackingByClock = new Set<string>();

function clockName(g: Game): string {
  const c = g.timer.config;
  const choice = clockChoice(c);
  if (choice !== "off" && choice !== "custom")
    return `${t(`timer.quick.${choice}`)} · ${t(`timer.quick.${choice}.hint`)}`;
  if (c.mode === "off" && c.match)
    return `${t("timer.quick.round")} · ${shortDuration(c.match.totalMs)}`;
  return t(`timer.mode.${c.mode}`);
}

const quickName = (id: QuickClockId) =>
  `${t(`timer.quick.${id}`)} (${t(`timer.quick.${id}.hint`)})`;

export function ClockSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const game = useGameStore((s) => s.session?.game);
  const dispatch = useGameStore((s) => s.dispatch);
  /** A clock was picked; what is still to be answered before it starts. */
  const [pending, setPending] = useState<{ id: QuickClockId; ask: "restart" | "turn" } | null>(
    null,
  );
  if (!game) return null;

  const kind = clockControlKind(game);
  const on = kind !== "off";
  const choice = clockChoice(game.timer.config);

  const turnOn = (id: QuickClockId, first?: SeatId) => {
    const playing = isInProgress(game);
    if (!tracksTurns(game)) trackingByClock.add(game.id);
    if (first) dispatch({ type: "SET_FIRST_PLAYER", seatId: first });
    dispatch({
      type: "TIMER_RESET_CLOCKS",
      config: quickClockPatch(id, game.preset.defaults.timer),
    });
    // Before the first turn the table starts it when everybody is ready (START in the menu).
    if (playing) startClocks();
    closeWithoutResume();
  };
  const pick = (id: QuickClockId, confirmed = false) => {
    if (on && kind !== "start" && !confirmed) return setPending({ id, ask: "restart" });
    const each = QUICK_CLOCKS.find((c) => c.id === id)?.kind === "each";
    // Nobody has counted turns so far: the app can't know whose turn it is.
    if (each && !tracksTurns(game) && isInProgress(game)) return setPending({ id, ask: "turn" });
    turnOn(id);
  };
  const turnOff = () => {
    dispatch({ type: "TIMER_RESET_CLOCKS", config: quickClockPatch("off") });
    if (trackingByClock.delete(game.id))
      dispatch({ type: "SET_OPTION", key: "turnTracking", value: false });
    closeWithoutResume();
  };

  const status =
    kind === "running"
      ? t("board.clock.running")
      : kind === "paused"
        ? // The menu itself pauses: that is not what this line is about.
          t(game.timer.pausedReason === "menu" ? "board.clock.running" : "board.clock.paused")
        : t("board.clock.ready");
  const byHand = kind === "paused" && game.timer.pausedReason !== "menu";

  let body;
  if (pending?.ask === "turn") {
    body = (
      <div data-testid="clock-whose-turn">
        <h3 className="text-xl font-bold">{t("board.clock.whose")}</h3>
        <p className="mb-3 text-fg-muted">{t("board.clock.whoseHint")}</p>
        <div className="grid grid-cols-2 gap-2">
          {aliveSeats(game).map((s) => (
            <Button
              key={s.id}
              size="lg"
              className="justify-start px-3"
              data-testid={`clock-turn-${s.id}`}
              onTap={() => turnOn(pending.id, s.id)}
              icon={
                <span
                  aria-hidden
                  className="size-4 shrink-0 rounded-full"
                  style={{ background: s.color }}
                />
              }
            >
              <span className="truncate">{s.name}</span>
            </Button>
          ))}
        </div>
      </div>
    );
  } else if (pending) {
    body = (
      <div data-testid="clock-restart">
        <p className="mb-4 text-lg">{t("board.clock.restart", { clock: quickName(pending.id) })}</p>
        <div className="flex gap-2">
          <Button className="flex-1" onTap={() => setPending(null)}>
            {t("common.cancel")}
          </Button>
          <Button
            className="flex-1"
            variant="primary"
            data-testid="clock-restart-ok"
            onTap={() => pick(pending.id, true)}
          >
            {t("board.clock.restartOk")}
          </Button>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        {on ? (
          <section className="mb-4 rounded-2xl bg-surface-2 p-3" data-testid="clock-current">
            <p className="text-lg font-semibold">
              {t("board.clock.current", { clock: clockName(game) })}
            </p>
            <p className="mb-3 text-fg-muted">{status}</p>
            <div className="flex gap-2">
              {kind === "start" ? (
                <Button
                  className="flex-1 bg-success font-bold text-black"
                  variant="primary"
                  data-testid="clock-start"
                  icon={<Play aria-hidden size={20} />}
                  onTap={() => {
                    startClocks();
                    closeWithoutResume();
                  }}
                >
                  {t("board.clock.start")}
                </Button>
              ) : byHand ? (
                <Button
                  className="flex-1"
                  variant="primary"
                  data-testid="clock-resume"
                  icon={<Play aria-hidden size={20} />}
                  onTap={() => {
                    dispatch({ type: "TIMER_RESUME" });
                    closeWithoutResume();
                  }}
                >
                  {t("board.clock.resume")}
                </Button>
              ) : (
                kind !== "ended" && (
                  <Button
                    className="flex-1"
                    data-testid="clock-pause"
                    icon={<Pause aria-hidden size={20} />}
                    onTap={() => {
                      if (kind === "running") dispatch({ type: "TIMER_PAUSE", reason: "user" });
                      keepClocksPaused();
                    }}
                  >
                    {t("board.clock.pause")}
                  </Button>
                )
              )}
              <Button
                className="flex-1"
                variant="outline"
                data-testid="clock-off"
                icon={<TimerOff aria-hidden size={20} />}
                onTap={turnOff}
              >
                {t("board.clock.off")}
              </Button>
            </div>
          </section>
        ) : (
          <p className="mb-3 text-fg-muted">
            {t(isInProgress(game) ? "board.clock.pick" : "board.clock.pickNew")}
          </p>
        )}
        {on && (
          <h3 className="mb-2 text-sm font-semibold text-fg-muted">{t("board.clock.change")}</h3>
        )}
        <div className="grid grid-cols-2 gap-2">
          {QUICK_CLOCKS.map((c) => (
            <Choice
              key={c.id}
              testId={`clock-${c.id}`}
              name={t(`timer.quick.${c.id}`)}
              hint={t(`timer.quick.${c.id}.hint`)}
              current={choice === c.id}
              onTap={() => pick(c.id)}
            />
          ))}
          <Choice
            testId="clock-custom"
            name={t("board.clock.custom")}
            hint={t("board.clock.customHint")}
            current={choice === "custom"}
            onTap={() => {
              onClose();
              // Settings opens once this sheet has left the browser history.
              afterOverlayClose(() => router.push("/settings#clock"));
            }}
            more
          />
        </div>
      </>
    );
  }

  return (
    <Sheet open onClose={onClose} title={t("board.clock.title")} testId="clock-sheet">
      {body}
    </Sheet>
  );
}

function Choice({
  testId,
  name,
  hint,
  current,
  more = false,
  onTap,
}: {
  testId: string;
  name: string;
  hint: string;
  current: boolean;
  more?: boolean;
  onTap: () => void;
}) {
  return (
    <TapButton
      data-testid={testId}
      aria-current={current || undefined}
      onTap={onTap}
      className={cn(
        "flex min-h-[4.5rem] items-center gap-2 rounded-2xl bg-surface-2 px-4 py-2 text-left transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent",
        current && "ring-2 ring-accent",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-bold leading-tight">{name}</span>
        <span className="block text-sm text-fg-muted">{hint}</span>
      </span>
      {more && <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-muted" />}
    </TapButton>
  );
}
