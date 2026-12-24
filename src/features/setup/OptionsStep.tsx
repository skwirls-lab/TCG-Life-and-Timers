"use client";
/** Setup, last step: the clock first, then the starting value, who begins and the counters. */
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button, Toggle } from "@/components/ui";
import {
  FIRST_PLAYER_RULES,
  primaryCounter,
  type FirstPlayerRule,
  type Preset,
  type TimerConfig,
} from "@/engine";
import { Select } from "@/features/settings/Select";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/profiles";
import "@/lib/i18n/scoped/setup";
import { perSeatChips } from "@/presets";
import { rememberPresetOption } from "@/state/presetDefaults";
import { SetupClock } from "./SetupClock";
import { StartValuePicker } from "./StartValuePicker";
import {
  effectiveStart,
  offersStartPicker,
  optionalCounters,
  seatStart,
  seatThreshold,
  setSeatClockExtra,
  setTimer,
  toggleCounter,
  updateSeat,
  usesCommanders,
  type SetupState,
} from "./setupModel";

const FIRST_PLAYER_LABELS: Record<FirstPlayerRule, Parameters<typeof t>[0]> = {
  random: "shell.firstPlayer.random",
  choose: "shell.firstPlayer.choose",
  loser: "shell.firstPlayer.loser",
  winner: "shell.firstPlayer.winner",
  rolloff: "shell.firstPlayer.rolloff",
};

interface Props {
  state: SetupState;
  preset: Preset;
  onChange: (next: (s: SetupState) => SetupState) => void;
}

export function OptionsStep({ state, preset, onChange }: Props) {
  const primary = primaryCounter(preset);
  const seatName = (i: number) =>
    state.seats[i]!.name.trim() || t("shell.setup.seat.placeholder", { n: i + 1 });
  return (
    <div className="flex flex-col gap-6">
      <SetupClock
        timer={state.timer}
        gameTypeTimer={preset.defaults.timer}
        onChange={(patch: Partial<TimerConfig>) => onChange((s) => setTimer(s, patch))}
        seats={state.seats.map((s, i) => ({
          key: s.key,
          name: seatName(i),
          extraMs: s.clockExtraMs ?? 0,
        }))}
        onSeatExtra={(key, ms) =>
          onChange((s) =>
            setSeatClockExtra(
              s,
              s.seats.findIndex((x) => x.key === key),
              ms,
            ),
          )
        }
      />
      {offersStartPicker(preset) && (
        <div className="flex flex-col gap-2">
          <h3 className="text-lg">{t("shell.settings.start.title", { counter: primary.name })}</h3>
          <StartValuePicker
            label={t("shell.settings.start.title", { counter: primary.name })}
            values={preset.quickStartValues ?? [primary.start]}
            value={effectiveStart(state, preset)}
            onChange={(v) => onChange((s) => ({ ...s, startValue: v }))}
            testId="setup-start"
          />
        </div>
      )}
      <PerSeatValues state={state} preset={preset} onChange={onChange} seatName={seatName} />
      <div className="flex flex-col">
        <div className="flex min-h-14 items-center gap-3">
          <span className="flex-1 text-lg">{t("shell.settings.firstPlayer.title")}</span>
          <Select
            label={t("shell.settings.firstPlayer.title")}
            value={state.firstPlayerRule}
            testId="setup-first-player"
            options={FIRST_PLAYER_RULES.map((r) => ({
              value: r,
              label: t(FIRST_PLAYER_LABELS[r]),
            }))}
            onChange={(firstPlayerRule) => onChange((s) => ({ ...s, firstPlayerRule }))}
          />
        </div>
        {usesCommanders(preset) && (
          // PROF-010/ART-008: remembered as the preset's default (also in Settings → Gameplay).
          <div className="flex min-h-14 items-center gap-3" data-testid="setup-commander-art-row">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-lg">{t("profiles.commanderArt.title")}</span>
              <span className="text-sm text-fg-muted">{t("profiles.commanderArt.subtitle")}</span>
            </span>
            <Toggle
              label={t("profiles.commanderArt.title")}
              checked={state.commanderArt}
              onChange={(on) => {
                onChange((s) => ({ ...s, commanderArt: on }));
                void rememberPresetOption(preset.id, "commanderArt", on).catch(() => undefined);
              }}
              testId="setup-commander-art"
            />
          </div>
        )}
      </div>
      <Counters state={state} preset={preset} onChange={onChange} />
    </div>
  );
}

/** The counters that are on; the rest (Commander has a dozen) stay behind one button. */
function Counters({ state, preset, onChange }: Props) {
  const all = optionalCounters(preset);
  // As it was when the step opened: one that is switched off stays where it is.
  const [first] = useState(() => new Set(state.enabledCounters));
  const [more, setMore] = useState(false);
  if (all.length === 0) return null;
  const rest = all.filter((c) => !first.has(c.id));
  const row = (c: (typeof all)[number]) => (
    <div key={c.id} className="flex min-h-14 items-center gap-3">
      <span className="flex-1">{c.name}</span>
      <Toggle
        label={c.name}
        checked={state.enabledCounters.includes(c.id)}
        onChange={(on) => onChange((s) => toggleCounter(s, c.id, on))}
        testId={`setup-counter-${c.id}`}
      />
    </div>
  );
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-lg">{t("shell.settings.counters.title")}</h3>
      {all.filter((c) => first.has(c.id)).map(row)}
      {rest.length === all.length && !more && (
        <p className="text-sm text-fg-muted">{t("shell.setup.counters.none")}</p>
      )}
      {more
        ? rest.map(row)
        : rest.length > 0 && (
            <Button
              variant="ghost"
              className="-mx-2 justify-between px-2 text-fg-muted"
              onClick={() => setMore(true)}
              data-testid="setup-more-counters"
            >
              {t("shell.setup.counters.more", { n: rest.length })}
              <ChevronDown aria-hidden size={20} />
            </Button>
          )}
    </div>
  );
}

/** PRE-013: a leader, base or hero of its own per seat. */
function PerSeatValues({
  state,
  preset,
  onChange,
  seatName,
}: Props & { seatName: (i: number) => string }) {
  const chips = perSeatChips(preset);
  if (!chips) return null;
  const primary = primaryCounter(preset);
  const limitLabel = chips.threshold ? (primary.threshold?.label ?? "") : "";
  return (
    <div className="flex flex-col gap-2" data-testid="setup-per-seat">
      <h3 className="text-lg">
        {limitLabel
          ? t("shell.perSeat.limitTitle", { label: limitLabel })
          : t("shell.settings.perSeatStart.title")}
      </h3>
      <p className="text-sm text-fg-muted">
        {limitLabel
          ? t("shell.perSeat.limitHint", {
              label: limitLabel,
              counter: primary.name.toLocaleLowerCase(),
            })
          : t("shell.setup.perSeat.hint")}
      </p>
      <ul className="flex flex-col gap-3">
        {state.seats.map((seat, i) => {
          const name = seatName(i);
          const threshold = seatThreshold(state, preset, i);
          return (
            <li
              key={seat.key}
              className="flex flex-col gap-2 rounded-2xl bg-surface p-3"
              data-testid={`setup-per-seat-${i}`}
            >
              <span className="flex items-center gap-2 text-base font-semibold">
                <span
                  aria-hidden
                  className="size-3 rounded-full"
                  style={{ background: seat.color }}
                />
                {name}
              </span>
              {chips.start && (
                <StartValuePicker
                  label={t("shell.perSeat.start", { name, counter: primary.name })}
                  values={chips.start}
                  value={seatStart(state, preset, i)}
                  onChange={(v) => onChange((s) => updateSeat(s, i, { start: v }))}
                  testId={`setup-seat-${i}-start`}
                />
              )}
              {chips.threshold && threshold !== undefined && (
                <>
                  <span className="text-sm text-fg-muted">
                    {limitLabel ||
                      t(
                        primary.threshold?.outcome === "win"
                          ? "shell.perSeat.thresholdWin"
                          : "shell.perSeat.thresholdLose",
                        { counter: primary.name },
                      )}
                  </span>
                  <StartValuePicker
                    label={t("shell.perSeat.threshold", { name, counter: primary.name })}
                    values={chips.threshold}
                    value={threshold}
                    onChange={(v) => onChange((s) => updateSeat(s, i, { threshold: v }))}
                    testId={`setup-seat-${i}-threshold`}
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
