"use client";
/**
 * `/setup` wizard (T1.12, GAME-001): game → players + layout → seats → options → Start.
 * Start is available on every step, so a default game is 2 taps from the launcher (≤ 6 budget),
 * and every step is one tap away. Back goes through the steps the way they were visited.
 */
import { SHOW_VERIFY_HINTS } from "@/lib/presets/verifyHints";
import { ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, ChipRow, LockBadge, PageShell, useSnackbar } from "@/components/ui";
import type { Preset } from "@/engine";
import { usePageBoot } from "@/features/app-effects/usePageBoot";
import { useMounted } from "@/features/consent/useMounted";
import { lastPlayedPreset } from "@/features/preset-picker";
import { ThumbnailPicker, layoutThumbOptions } from "@/features/settings/Thumbnails";
import { SaveSetupSheet } from "@/features/setups/SaveSetupSheet";
import { afterSetupStart, loadSetupRefs, resolveGameType } from "@/features/setups/actions";
import {
  draftFromGame,
  draftFromSetupState,
  draftsEqual,
  stateFromSetup,
  suggestSetupName,
} from "@/features/setups/model";
import { getAnyPreset } from "@/lib/customPresets";
import { openPaywall } from "@/lib/entitlements/paywall";
import { useCan } from "@/lib/entitlements/store";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setups";
import "@/lib/i18n/scoped/setup";
import { useBackLevels } from "@/lib/nav/backLevels";
import { leavePage } from "@/lib/nav/useUpNavigation";
import { getSetup, updateSetup } from "@/lib/setups";
import {
  DEFAULT_PRESET_ID,
  getBuiltInPreset,
  hasUnverifiedValues,
  presetVerifyItems,
} from "@/presets";
import { getPresetDefaults } from "@/state/presetDefaults";
import { OptionsStep } from "./OptionsStep";
import { PresetList } from "./PresetList";
import { SeatsStep } from "./SeatsStep";
import {
  SETUP_LEVELS,
  clearSetupDraft,
  leaveSetupDraft,
  readSetupDraft,
  saveSetupDraft,
  type SetupSource,
  type WizardDraft,
} from "./setupDraft";
import {
  SETUP_STEPS,
  playerChoices,
  setPlayers,
  stateForPreset,
  switchGame,
  toNewGameConfig,
  type SetupState,
} from "./setupModel";
import { activeGame, startNewGame } from "./startGame";
import { StepTabs } from "./StepTabs";
import { useRegulars } from "./useRegulars";

const STEP_TITLES = {
  preset: "shell.setup.step.preset",
  players: "shell.setup.step.players",
  seats: "shell.setup.step.seats",
  options: "shell.setup.step.options",
} as const;

/** "Edit before starting" opens a preset at its seats (swap a deck, drop a player). */
const SEATS_STEP = SETUP_STEPS.indexOf("seats");

function defaultPreset(): Preset {
  return getBuiltInPreset(DEFAULT_PRESET_ID)!;
}

/** `/setup?setup=<id>` opens a preset for changes, `/setup?last=1` the last game. */
const urlParam = (name: string) => new URLSearchParams(window.location.search).get(name);

export function SetupWizard() {
  usePageBoot({ resume: false });
  // The exported page can't know about a setup that was left half done: look once we're live.
  const mounted = useMounted();
  const draft = useMemo(() => (mounted ? readSetupDraft() : null), [mounted]);
  return <Wizard key={draft ? "continued" : "new"} draft={draft} live={mounted} />;
}

/** @param live false for the exported page's first render, which mustn't replace the draft. */
function Wizard({ draft, live }: { draft: WizardDraft | null; live: boolean }) {
  const router = useRouter();
  const can78 = useCan("players7to8");
  const showSnack = useSnackbar((s) => s.show);
  const [state, setState] = useState<SetupState>(
    () => draft?.state ?? stateForPreset(defaultPreset(), undefined),
  );
  // The chosen preset object (built-in or custom, CUS-001); custom presets have no sync lookup.
  const [preset, setPreset] = useState<Preset>(() => draft?.preset ?? defaultPreset());
  const [source, setSource] = useState<SetupSource | null>(() => draft?.source ?? null);
  /** Steps gone through, the current one last: Back retraces them, never in circles. */
  const [path, setPath] = useState<number[]>(() => draft?.path ?? [0]);
  const [starting, setStarting] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  /** The game is decided (a restored draft, a preset, or the player's tap): stop looking. */
  const settled = useRef(draft !== null);
  /** Something was tapped or typed: from here on it is worth keeping (setupDraft.ts). */
  const touched = useRef(draft !== null);
  const change = (next: (s: SetupState) => SetupState) => {
    touched.current = true;
    setState(next);
  };
  const choice = useRef(0);
  const regulars = useRegulars();

  const stepIndex = path.at(-1)!;
  const step = SETUP_STEPS[stepIndex]!;
  const last = stepIndex === SETUP_STEPS.length - 1;
  const goTo = (i: number) => {
    touched.current = true;
    setPath((p) => (p.includes(i) ? p.slice(0, p.indexOf(i) + 1) : [...p, i]));
  };
  useBackLevels(SETUP_LEVELS, path.length - 1, () =>
    setPath((p) => (p.length > 1 ? p.slice(0, -1) : p)),
  );

  // A new setup ends the one before it.
  useEffect(() => {
    if (live && !draft) clearSetupDraft();
  }, [live, draft]);
  useEffect(() => {
    if (live && touched.current && !starting) saveSetupDraft({ path, state, preset, source });
  }, [live, path, state, preset, source, starting]);
  useEffect(() => () => leaveSetupDraft(), []);

  // What this setup opens with: the preset or the last game named in the URL ("Edit before
  // starting"), else the game type that was played last with its stored defaults (SET-012).
  useEffect(() => {
    if (settled.current) return;
    let alive = true;
    void (async () => {
      const id = urlParam("setup");
      const game = !id && urlParam("last") ? await activeGame() : null;
      if (id || game) {
        const setup = id ? await getSetup(id).catch(() => undefined) : undefined;
        const opened = setup ?? (game ? draftFromGame(game) : undefined);
        const gameType = opened && ((await resolveGameType(opened)) ?? game?.preset);
        if (!opened || !gameType) return;
        const loaded = stateFromSetup(opened, gameType, await loadSetupRefs(opened));
        if (!alive) return;
        settled.current = true;
        setPreset(gameType);
        setState(loaded);
        setPath([SEATS_STEP]);
        if (setup) setSource({ setup, baseline: draftFromSetupState(loaded, gameType) });
        return;
      }
      const lastId = await lastPlayedPreset().catch(() => undefined);
      const lastPreset = lastId ? await getAnyPreset(lastId).catch(() => undefined) : undefined;
      const first = lastPreset && !lastPreset.hidden ? lastPreset : defaultPreset();
      const defaults = await getPresetDefaults(first.id).catch(() => undefined);
      if (!alive || settled.current || (first.id === DEFAULT_PRESET_ID && !defaults)) return;
      setPreset(first);
      // Whoever sat down in the meantime stays.
      setState((s) => stateForPreset(first, defaults, s));
    })().catch((e: unknown) => console.warn("[setup] could not open", e));
    return () => {
      alive = false;
    };
  }, []);

  const choosePreset = async (p: Preset) => {
    settled.current = true;
    const mine = ++choice.current;
    const defaults = await getPresetDefaults(p.id).catch(() => undefined);
    if (mine !== choice.current) return; // another card was tapped meanwhile
    setPreset(p);
    change((s) => switchGame(s, p, defaults));
  };

  const snapshot = useMemo(() => draftFromSetupState(state, preset), [state, preset]);
  const changed = source !== null && !draftsEqual(snapshot, source.baseline);

  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const game = await startNewGame(toNewGameConfig(state, preset));
      if (!game) {
        setStarting(false); // the Who-won prompt was closed: keep the current game (HIST-031)
        return;
      }
      if (source) {
        await afterSetupStart(game.id, source.setup.id);
        if (changed) offerUpdate(source);
      }
      clearSetupDraft();
      leavePage(() => router.push("/play"));
    } catch (e) {
      console.warn("[setup] start failed", e);
      setStarting(false);
    }
  };

  const update = (src: SetupSource) =>
    updateSetup(src.setup.id, snapshot)
      .then((setup) => {
        setSource({ setup, baseline: snapshot });
        showSnack({ message: t("setups.save.updated", { name: setup.name }) });
      })
      .catch(() => showSnack({ message: t("setups.save.failed") }));

  /** Started from a preset with changes: offer "Update the preset?" once (on the board). */
  const offerUpdate = (src: SetupSource) =>
    showSnack({
      message: t("setups.updatePrompt", { name: src.setup.name }),
      actionLabel: t("setups.updatePrompt.action"),
      durationMs: 10_000,
      onAction: () => void update(src),
    });

  const verifyItems =
    SHOW_VERIFY_HINTS && hasUnverifiedValues(preset) ? presetVerifyItems(preset) : [];
  const footerButton = "min-w-0 flex-1 basis-0 whitespace-nowrap px-3";

  const footer = (
    <>
      {source ? (
        <Button
          size="lg"
          variant="secondary"
          className={footerButton}
          disabled={!changed}
          onClick={() => void update(source)}
          data-testid="setup-save-changes"
        >
          {t(changed ? "shell.setup.saveChanges" : "shell.setup.saved")}
        </Button>
      ) : last ? (
        <Button
          size="lg"
          variant="secondary"
          className={`${footerButton} text-base`}
          onClick={() => setSaveOpen(true)}
          data-testid="setup-save-preset"
        >
          {t("setups.save.action")}
        </Button>
      ) : (
        <Button
          size="lg"
          variant="secondary"
          className={footerButton}
          onClick={() => goTo(stepIndex + 1)}
          data-testid="setup-next"
        >
          {t("shell.setup.next")}
        </Button>
      )}
      <Button
        size="lg"
        variant="primary"
        className={footerButton}
        disabled={starting}
        onClick={() => void start()}
        data-testid="setup-start-game"
      >
        {t("shell.setup.start")}
      </Button>
    </>
  );

  return (
    <PageShell title={source?.setup.name ?? t("shell.setup.title")} testId="setup" footer={footer}>
      <StepTabs step={stepIndex} onStep={goTo} />
      <h2 className="sr-only" data-testid={`setup-step-${step}`}>
        {t(STEP_TITLES[step])}
      </h2>

      {step === "preset" && (
        <div className="pt-3">
          <PresetList
            value={state.presetId}
            onChange={(p) => void choosePreset(p)}
            label={t("shell.setup.step.preset")}
            testIdPrefix="setup-preset"
            recordRecent={false}
          />
          <Link
            href="/builder"
            data-testid="setup-game-types"
            className="mt-4 flex min-h-14 items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="flex flex-1 flex-col">
              <span className="font-medium">{t("shell.setup.builderLink")}</span>
              <span className="text-sm text-fg-muted">{t("shell.setup.builderHint")}</span>
            </span>
            <ChevronRight aria-hidden size={20} className="text-fg-muted" />
          </Link>
        </div>
      )}

      {step === "players" && (
        <div className="pt-3">
          <PlayersStep state={state} preset={preset} can78={can78} onChange={change} />
        </div>
      )}

      {step === "seats" && (
        <div className="pt-1.5">
          <SeatsStep
            state={state}
            preset={preset}
            data={regulars}
            can78={can78}
            onChange={change}
          />
        </div>
      )}

      {step === "options" && (
        <div className="pt-3">
          <OptionsStep state={state} preset={preset} onChange={change} />
          {verifyItems.length > 0 && (
            <div
              className="mt-4 flex items-start gap-2 rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm"
              data-testid="setup-verify-hint"
              role="note"
            >
              <TriangleAlert aria-hidden size={18} className="mt-0.5 shrink-0 text-warning" />
              <span>
                {t("shell.setup.verifyHint", {
                  preset: preset.name,
                  items: verifyItems.map((v) => v.target).join(", "),
                })}
              </span>
            </div>
          )}
          {source && (
            <Button
              variant="ghost"
              block
              className="mt-4"
              onClick={() => setSaveOpen(true)}
              data-testid="setup-save-as-new"
            >
              {t("setups.save.asNew")}
            </Button>
          )}
        </div>
      )}

      <SaveSetupSheet
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        draft={saveOpen ? snapshot : null}
        suggestion={suggestSetupName(
          state.seats.map((s) => s.name),
          preset.name,
        )}
        source={source?.setup ?? null}
        onSaved={(setup) => setSource({ setup, baseline: snapshot })}
      />
    </PageShell>
  );
}

function PlayersStep({
  state,
  preset,
  can78,
  onChange,
}: {
  state: SetupState;
  preset: Preset;
  can78: boolean;
  onChange: (next: (s: SetupState) => SetupState) => void;
}) {
  const choices = playerChoices(preset);
  const locked = (n: number) => !can78 && choices.some((c) => c.value === n && c.pro);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h3 className="text-lg">{t("shell.settings.players.title")}</h3>
        <ChipRow
          fill
          label={t("shell.settings.players.title")}
          testId="setup-players"
          value={state.players}
          options={choices.map((c) => ({ value: c.value, locked: c.pro && !can78 }))}
          // PAY (T7.1): a locked 7/8 chip opens the paywall instead of applying.
          onChange={(n) =>
            locked(n) ? openPaywall("players7to8") : onChange((s) => setPlayers(s, preset, n))
          }
        />
        {choices.some((c) => c.pro) && !can78 && (
          <p className="flex items-center gap-2 text-sm text-fg-muted">
            <LockBadge /> {t("shell.settings.players.proNote")}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-lg">{t("shell.settings.layout.title")}</h3>
        <ThumbnailPicker
          label={t("shell.settings.layout.title")}
          testId="setup-layout"
          value={state.layoutId}
          options={layoutThumbOptions(state.players)}
          onChange={(layoutId) => onChange((s) => ({ ...s, layoutId }))}
        />
      </div>
    </div>
  );
}
