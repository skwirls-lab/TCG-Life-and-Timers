"use client";
/**
 * Setup "Clock" section, first thing on the Options step (GAME-001, §13.1-C, D-058): no clock, a
 * named one in one tap (src/features/timer/quickClocks.ts), or Custom, which opens every field:
 * timer mode, time per player, increment / delay, time per turn, the round timer and what happens
 * at 0:00. Every clock option is free.
 */
import { useState } from "react";
import { ChipRow, Toggle } from "@/components/ui";
import { BLOCKERS_TIMEOUTS, TIMEOUT_ACTIONS, TIMER_MODES, type TimerConfig } from "@/engine";
import { Select } from "@/features/settings/Select";
import {
  BANK_MINUTES,
  BANK_MODES,
  MATCH_MINUTES,
  MIN,
  PER_TURN_MODES,
  PER_TURN_MS,
  STEP_SECONDS,
  HOLD_DELAY_SECONDS,
  shortDuration,
} from "@/features/timer/model";
import {
  QUICK_CLOCK_IDS,
  clockChoice,
  quickClockPatch,
  type ClockChoice,
} from "@/features/timer/quickClocks";
import { BLOCKERS_SECONDS, blockersSettings, seatTimesOn } from "@/features/timer/seatTimes";
import { SeatTimesEditor, type SeatTimeRow } from "@/features/timer/SeatTimesEditor";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import "@/lib/i18n/scoped/timerSettings";
import { cn } from "@/lib/ui/cn";

interface Props {
  timer: TimerConfig;
  onChange: (patch: Partial<TimerConfig>) => void;
}

interface ClockProps extends Props {
  /** The game type's own timer: where a round's extra turns come from. */
  gameTypeTimer: TimerConfig;
  /** TMR-060: the seats (setup order) with their extra clock time. */
  seats?: readonly SeatTimeRow[];
  onSeatExtra?: (key: string, extraMs: number) => void;
}

const CHOICES: readonly ClockChoice[] = ["off", ...QUICK_CLOCK_IDS, "custom"];

export function SetupClock({
  timer,
  gameTypeTimer,
  onChange,
  seats = [],
  onSeatExtra,
}: ClockProps) {
  // Seats with their own time make it a clock of its own, whatever the base time is.
  const uneven = seatTimesOn(timer) && seats.some((s) => s.extraMs !== 0);
  const current = uneven ? "custom" : clockChoice(timer);
  const [customOpen, setCustomOpen] = useState(false);
  const choice = customOpen ? "custom" : current;
  const extraTurns = timer.match?.extraTurns ?? 0;

  const choose = (id: ClockChoice) => {
    setCustomOpen(id === "custom");
    if (id !== "custom") onChange(quickClockPatch(id, gameTypeTimer));
    // Custom starts from what is on; from nothing, with a chess clock to adjust.
    else if (current === "off") onChange({ mode: "bank" });
  };

  return (
    <section className="flex flex-col gap-3" data-testid="setup-clock" data-choice={choice}>
      <h3 className="text-lg">{t("shell.setup.clock.title")}</h3>
      <div
        role="radiogroup"
        aria-label={t("shell.setup.clock.title")}
        className="flex flex-wrap gap-2"
      >
        {CHOICES.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={choice === id}
            data-testid={`setup-clock-${id}`}
            onClick={() => choose(id)}
            className={cn(
              "flex min-h-16 flex-1 basis-[30%] flex-col items-center justify-center gap-0.5 rounded-2xl px-2 py-2 text-center transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent",
              choice === id ? "bg-surface-2 ring-2 ring-accent" : "bg-surface hover:bg-surface-2",
            )}
          >
            <span className="font-semibold leading-tight">{t(`timer.quick.${id}`)}</span>
            {id !== "off" && (
              <span className="text-sm leading-tight text-fg-muted">
                {id === "custom" ? t("shell.setup.clock.customHint") : t(`timer.quick.${id}.hint`)}
              </span>
            )}
          </button>
        ))}
      </div>
      {choice === "round" && extraTurns > 0 && (
        <p className="text-sm text-fg-muted" data-testid="setup-clock-extra-turns">
          {t("shell.setup.clock.extraTurns", { n: extraTurns })}
        </p>
      )}
      {choice === "custom" && (
        <CustomClock timer={timer} onChange={onChange} seats={seats} onSeatExtra={onSeatExtra} />
      )}
    </section>
  );
}

function CustomClock({
  timer,
  onChange,
  seats = [],
  onSeatExtra,
}: Omit<ClockProps, "gameTypeTimer">) {
  const mode = timer.mode;
  const bankKey = mode === "perTurnReserve" ? "reserveMs" : "bankMs";
  const showBank = BANK_MODES.includes(mode) || mode === "perTurnReserve";
  const showStep = mode === "bankIncrement" || mode === "bankDelay";
  const showPerTurn = PER_TURN_MODES.includes(mode);
  const limited = mode !== "off" && mode !== "countup";
  const round = timer.match;

  return (
    <div
      className="flex flex-col gap-3 rounded-2xl bg-surface p-3"
      data-testid="setup-clock-fields"
    >
      <div className="flex min-h-12 items-center gap-3">
        <span className="flex-1">{t("shell.setup.clock.mode")}</span>
        <Select
          label={t("shell.setup.clock.mode")}
          value={mode}
          testId="setup-clock-mode"
          options={TIMER_MODES.map((m) => ({
            value: m,
            label: m === "off" ? t("shell.setup.clock.noPlayerClocks") : t(`timer.mode.${m}`),
          }))}
          onChange={(m) => onChange({ mode: m })}
        />
      </div>
      {showBank && (
        <div className="flex flex-col gap-2">
          <span>
            {t("timer.settings.bank.title")}{" "}
            <span className="text-sm text-fg-muted">({t("shell.setup.clock.minutes")})</span>
          </span>
          <ChipRow
            label={t("timer.settings.bank.title")}
            testId="setup-clock-bank"
            value={timer[bankKey] % MIN === 0 ? timer[bankKey] / MIN : null}
            options={BANK_MINUTES.map((m) => ({ value: m }))}
            onChange={(m) => onChange({ [bankKey]: m * MIN })}
          />
        </div>
      )}
      {showStep && (
        <div className="flex flex-col gap-2">
          <span>
            {t(
              mode === "bankDelay" ? "timer.settings.step.delay" : "timer.settings.step.increment",
            )}{" "}
            <span className="text-sm text-fg-muted">({t("timer.settings.step.subtitle")})</span>
          </span>
          <ChipRow
            label={t(
              mode === "bankDelay" ? "timer.settings.step.delay" : "timer.settings.step.increment",
            )}
            testId="setup-clock-step"
            value={Math.round((mode === "bankDelay" ? timer.delayMs : timer.incrementMs) / 1000)}
            options={STEP_SECONDS.map((s) => ({ value: s }))}
            onChange={(s) =>
              onChange(mode === "bankDelay" ? { delayMs: s * 1000 } : { incrementMs: s * 1000 })
            }
          />
        </div>
      )}
      {mode === "bankDelay" &&
        (["respondDelay", "returnDelay"] as const).map((id) => (
          <div key={id} className="flex flex-col gap-2">
            <span>
              {t(`timer.settings.${id}.title`)}{" "}
              <span className="text-sm text-fg-muted">({t(`timer.settings.${id}.subtitle`)})</span>
            </span>
            <ChipRow
              label={t(`timer.settings.${id}.title`)}
              testId={`setup-clock-${id}`}
              value={Math.round(
                ((id === "respondDelay" ? timer.respondDelayMs : timer.returnDelayMs) ?? 0) / 1000,
              )}
              options={HOLD_DELAY_SECONDS.map((sec) => ({
                value: sec,
                ...(sec === 0 ? { label: t("timer.settings.off") } : {}),
              }))}
              onChange={(sec) =>
                onChange(
                  id === "respondDelay"
                    ? { respondDelayMs: sec * 1000 }
                    : { returnDelayMs: sec * 1000 },
                )
              }
            />
          </div>
        ))}
      {showPerTurn && (
        <div className="flex flex-col gap-2">
          <span>{t("timer.settings.perTurn.title")}</span>
          <ChipRow
            label={t("timer.settings.perTurn.title")}
            testId="setup-clock-perTurn"
            value={timer.perTurnMs}
            options={PER_TURN_MS.map((ms) => ({ value: ms, label: shortDuration(ms) }))}
            onChange={(ms) => onChange({ perTurnMs: ms })}
          />
        </div>
      )}
      {limited && (
        <div className="flex min-h-14 items-center gap-3">
          <span className="flex-1">{t("timer.settings.timeoutAction.title")}</span>
          <Select
            label={t("timer.settings.timeoutAction.title")}
            value={timer.timeoutAction}
            testId="setup-clock-timeout"
            options={TIMEOUT_ACTIONS.map((a) => ({
              value: a,
              label: t(`timer.timeout.${a}`),
            }))}
            onChange={(a) => onChange({ timeoutAction: a })}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span>
          {t("timer.settings.match.title")}{" "}
          <span className="text-sm text-fg-muted">({t("shell.setup.clock.minutes")})</span>
        </span>
        <ChipRow
          label={t("timer.settings.match.title")}
          testId="setup-clock-match"
          value={(round?.totalMs ?? 0) / MIN}
          options={MATCH_MINUTES.map((m) => ({
            value: m,
            ...(m === 0 ? { label: t("timer.settings.off") } : {}),
          }))}
          onChange={(m) =>
            onChange({
              match: m ? { totalMs: m * MIN, extraTurns: round?.extraTurns ?? 0 } : undefined,
            })
          }
        />
      </div>
      {round && (
        <div className="flex min-h-12 items-center gap-3">
          <span className="flex-1">{t("timer.settings.extraTurns.title")}</span>
          <Select
            label={t("timer.settings.extraTurns.title")}
            value={String(round.extraTurns)}
            testId="setup-clock-match-turns"
            options={Array.from({ length: 11 }, (_, n) => ({ value: String(n), label: String(n) }))}
            onChange={(n) => onChange({ match: { ...round, extraTurns: Number(n) } })}
          />
        </div>
      )}
      {limited && (
        <SeatTimesEditor
          config={timer}
          on={seatTimesOn(timer)}
          rows={seats}
          testId="setup-seat-times"
          onToggle={(on) => onChange({ seatExtraMs: on ? {} : undefined })}
          onSeat={(key, ms) => onSeatExtra?.(key, ms)}
        />
      )}
      {mode !== "off" && <BlockersSetup timer={timer} onChange={onChange} />}
    </div>
  );
}

/** Declare-blockers window: on/off, length and the 0:00 house rule (free). */
export function BlockersSetup({ timer, onChange }: Props) {
  const b = blockersSettings(timer);
  return (
    <div className="flex flex-col gap-1" data-testid="setup-blockers">
      <div className="flex min-h-14 items-center gap-3">
        <span className="flex flex-1 flex-col">
          <span>{t("timer.settings.blockersWindow.title")}</span>
          <span className="text-sm text-fg-muted">
            {t("timer.settings.blockersWindow.subtitle")}
          </span>
        </span>
        <Toggle
          checked={b.on}
          onChange={(on) => onChange({ blockersWindow: on })}
          label={t("timer.settings.blockersWindow.title")}
          testId="setup-blockers-toggle"
        />
      </div>
      {b.on && (
        <>
          <div className="flex min-h-14 items-center gap-3">
            <span className="flex-1">{t("timer.settings.blockersMs.title")}</span>
            <Select
              label={t("timer.settings.blockersMs.title")}
              value={String(b.seconds)}
              testId="setup-blockers-ms"
              options={BLOCKERS_SECONDS.map((s) => ({
                value: String(s),
                label: t("timer.settings.seconds", { n: s }),
              }))}
              onChange={(s) => onChange({ blockersMs: Number(s) * 1000 })}
            />
          </div>
          <div className="flex min-h-14 items-center gap-3">
            <span className="flex-1">{t("timer.settings.blockersTimeout.title")}</span>
            <Select
              label={t("timer.settings.blockersTimeout.title")}
              value={b.timeout}
              testId="setup-blockers-timeout"
              options={BLOCKERS_TIMEOUTS.map((v) => ({
                value: v,
                label: t(`timer.blockersTimeout.${v}`),
              }))}
              onChange={(v) => onChange({ blockersTimeout: v })}
            />
          </div>
        </>
      )}
    </div>
  );
}
