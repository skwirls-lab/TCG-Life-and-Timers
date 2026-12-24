"use client";
/**
 * `/settings` (T1.14, SET-001, SET-010..015): a full, upright page generated from the registry.
 * Game-scope rows edit the game in progress (or the next game's defaults when there is none). Each
 * section shows its everyday rows; the rest is behind "Advanced", and the search finds everything.
 */
import { ChevronDown, CircleAlert, Search } from "lucide-react";
import { useId, useState } from "react";
import { Button, PageShell, SectionHeader, Sheet } from "@/components/ui";
import { usePageBoot } from "@/features/app-effects/usePageBoot";
import { InstallGuide } from "@/features/install/InstallGuide";
import { SettingsProCard } from "@/features/paywall/SettingsProCard";
import { PresetList } from "@/features/setup/PresetList";
import { t, tp } from "@/lib/i18n";
import "@/lib/i18n/scoped/account";
import "@/lib/i18n/scoped/settings";
import { afterOverlayClose } from "./afterOverlayClose";
import {
  SECTIONS,
  SECTION_ANCHORS,
  SECTION_TITLES,
  isAdvanced,
  searchSettings,
  visibleSettings,
  type ActionId,
  type SectionId,
  type SettingsContext,
  type SubPageId,
} from "./registry";
import { SettingRow, type RowHandlers } from "./SettingRow";
import { ImageCacheSheet } from "./ImageCacheSheet";
import { useSnackbar } from "@/components/ui/Snackbar";
import { shareApp, type ShareResult } from "@/lib/feedback/share";
import { useBackLevels } from "@/lib/nav/backLevels";
import { cn } from "@/lib/ui/cn";

const SHARE_MESSAGES: Record<
  ShareResult,
  "account.feedback.shared" | "account.feedback.copied" | "account.feedback.shareFailed" | null
> = {
  shared: "account.feedback.shared",
  copied: "account.feedback.copied",
  failed: "account.feedback.shareFailed",
  cancelled: null,
};
// TIMER-UI (W3): section C rows (registers on import) + SET-013 auto-pause, restart confirm, keypad.
import "@/features/timer/timerSettings";
import { TimerSettingsHost } from "@/features/timer/TimerSettingsHost";
import { useGameStore } from "@/state/gameStore";
import { SettingsSubPage } from "./SubPages";
import { useSettingsModel } from "./useSettingsModel";

function Section({
  section,
  ctx,
  handlers,
  open,
  onToggle,
}: {
  section: SectionId;
  ctx: SettingsContext;
  handlers: RowHandlers;
  /** The "Advanced" rows are showing. */
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const rows = visibleSettings(section, ctx);
  if (rows.length === 0) return null;
  const main = rows.filter((r) => !isAdvanced(r, ctx));
  const advanced = rows.filter((r) => isAdvanced(r, ctx));
  return (
    <section
      id={SECTION_ANCHORS[section]}
      aria-label={t(SECTION_TITLES[section])}
      className="scroll-mt-14"
      data-testid={`settings-section-${section}`}
    >
      <SectionHeader title={t(SECTION_TITLES[section])} dense />
      {main.map((def) => (
        <SettingRow key={def.id} def={def} ctx={ctx} handlers={handlers} />
      ))}
      {advanced.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={onToggle}
            className="-ml-1 flex min-h-11 items-center gap-1 rounded-xl pr-3 text-sm text-fg-muted hover:text-fg"
            data-testid={`settings-advanced-${section}`}
          >
            <ChevronDown
              aria-hidden
              size={18}
              className={cn("transition-transform", !open && "-rotate-90")}
            />
            {t("shell.settings.advanced")}
          </button>
          <div id={id} hidden={!open}>
            {open &&
              advanced.map((def) => (
                <SettingRow key={def.id} def={def} ctx={ctx} handlers={handlers} />
              ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Matching rows with the section they live in; a note when a clock setting needs a clock. */
function SearchResults({
  query,
  ctx,
  handlers,
}: {
  query: string;
  ctx: SettingsContext;
  handlers: RowHandlers;
}) {
  const { rows, needsClock } = searchSettings(query, ctx);
  return (
    <div className="mt-3" data-testid="settings-results">
      <p role="status" className="sr-only">
        {tp("shell.settings.search.count", rows.length)}
      </p>
      {rows.map((def, i) => (
        <div key={def.id}>
          {def.section !== rows[i - 1]?.section && (
            <h2 className="mt-3 text-sm text-fg-muted">{t(SECTION_TITLES[def.section])}</h2>
          )}
          <SettingRow def={def} ctx={ctx} handlers={handlers} />
        </div>
      ))}
      {rows.length === 0 && !needsClock && (
        <p className="py-8 text-center text-fg-muted" data-testid="settings-no-results">
          {t("shell.settings.search.none", { query })}
        </p>
      )}
      {needsClock && (
        <p className="py-4 text-sm text-fg-muted" data-testid="settings-needs-clock">
          {t("shell.settings.search.needsClock")}
        </p>
      )}
    </div>
  );
}

export function SettingsPage() {
  usePageBoot();
  const model = useSettingsModel();
  const { ctx } = model;
  const [query, setQuery] = useState("");
  // Kept here, so a sub-page comes back to the page as it was left.
  const [advanced, setAdvanced] = useState<readonly SectionId[]>([]);
  const [presetPicker, setPresetPicker] = useState(false);
  const [sub, setSub] = useState<SubPageId | null>(null);
  useBackLevels("settings", sub ? 1 : 0, () => setSub(null));

  const [cacheSheet, setCacheSheet] = useState(false);
  const [installGuide, setInstallGuide] = useState(false);
  const runAction = (action: ActionId) => {
    if (action === "saveDefaults") void model.saveDefaults();
    else if (action === "restoreDefaults") void model.restoreDefaults();
    else if (action === "clearImageCache") setCacheSheet(true);
    else if (action === "install") setInstallGuide(true);
    else if (action === "share") {
      // SET-040 (A-11e): Web Share, else copy the link.
      void shareApp({
        title: t("account.feedback.shareTitle"),
        text: t("account.feedback.shareText"),
      }).then((r) => {
        const key = SHARE_MESSAGES[r];
        if (key) useSnackbar.getState().show({ message: t(key) });
      });
    }
  };

  const handlers: RowHandlers = {
    apply: model.apply,
    openPresetPicker: () => setPresetPicker(true),
    openSubPage: setSub,
    runAction,
  };
  const searching = query.trim() !== "";
  const known = useGameStore((s) => s.loadState === "loaded");

  if (sub) {
    return (
      <SettingsSubPage
        page={sub}
        ctx={ctx}
        onClose={() => setSub(null)}
        applyDraft={model.applyDraft}
        applyTimer={(patch) => model.apply({ kind: "timer", patch })}
      />
    );
  }

  return (
    <PageShell title={t("shell.settings.title")} testId="settings">
      <div className="relative mt-3">
        <Search
          aria-hidden
          size={20}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("shell.settings.search")}
          placeholder={t("shell.settings.search")}
          enterKeyHint="search"
          autoComplete="off"
          className="min-h-11 w-full rounded-xl bg-surface pl-10 pr-3 text-base outline-none placeholder:text-fg-muted focus-visible:outline-2 focus-visible:outline-accent"
          data-testid="settings-search"
        />
      </div>
      {ctx.game && (
        <p
          className="mt-3 flex items-start gap-2 rounded-xl bg-accent/10 p-3 text-sm ring-1 ring-accent/40"
          data-testid="settings-scope"
          data-scope="game"
        >
          <CircleAlert aria-hidden size={18} className="mt-px shrink-0 text-accent" />
          <span>
            <strong className="block font-semibold">{t("shell.settings.scope.game")}</strong>
            {!searching && (
              <span className="text-fg-muted">
                {t("shell.settings.scope.gameHint", { preset: ctx.preset.name })}
              </span>
            )}
          </span>
        </p>
      )}
      {searching ? (
        <SearchResults query={query} ctx={ctx} handlers={handlers} />
      ) : (
        <>
          <SettingsProCard />
          {!ctx.game && (
            <p
              className="mt-3 text-sm text-fg-muted"
              data-testid="settings-scope"
              data-scope={known ? "next" : undefined}
            >
              {/* Empty until it's known that no game is running (and the page answers taps). */}
              {known ? t("shell.settings.scope.next", { preset: ctx.preset.name }) : "\u00a0"}
            </p>
          )}
          {SECTIONS.map((section) => (
            <Section
              key={section}
              section={section}
              ctx={ctx}
              handlers={handlers}
              open={advanced.includes(section)}
              onToggle={() =>
                setAdvanced((list) =>
                  list.includes(section) ? list.filter((s) => s !== section) : [...list, section],
                )
              }
            />
          ))}
        </>
      )}

      <ImageCacheSheet open={cacheSheet} onClose={() => setCacheSheet(false)} />
      <InstallGuide open={installGuide} onClose={() => setInstallGuide(false)} />
      <Sheet
        open={presetPicker}
        onClose={() => setPresetPicker(false)}
        title={t("shell.settings.preset.title")}
        testId="settings-preset-picker"
      >
        <PresetList
          value={ctx.preset.id}
          label={t("shell.settings.preset.title")}
          testIdPrefix="settings-preset"
          onChange={(p) => {
            setPresetPicker(false);
            afterOverlayClose(() => void model.choosePreset(p));
          }}
        />
      </Sheet>

      <Sheet
        open={model.pending !== null}
        onClose={model.cancelPending}
        title={t("shell.settings.confirm.title")}
        testId="confirm-reset"
      >
        <p className="mb-4 text-base">{t("shell.settings.confirm.body")}</p>
        <div className="flex gap-3">
          <Button
            className="flex-1"
            onClick={model.cancelPending}
            data-testid="confirm-reset-cancel"
          >
            {t("common.cancel")}
          </Button>
          <Button
            className="flex-1"
            variant="danger"
            onClick={() => void model.confirmPending()}
            data-testid="confirm-reset-continue"
          >
            {t("shell.settings.confirm.continue")}
          </Button>
        </div>
      </Sheet>
      <TimerSettingsHost
        config={ctx.draft.timer}
        onPatch={(patch) => model.apply({ kind: "timer", patch })}
      />
    </PageShell>
  );
}
