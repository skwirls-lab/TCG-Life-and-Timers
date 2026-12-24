"use client";
/**
 * "Save as preset" (saved setups): name the snapshot, then save it as a new preset or, when the
 * setup or game came from a preset, update that one. Used by the setup wizard and (lazily) by the
 * in-game center menu and the end of a game. With no room left on the free plan
 * (FREE_LIMITS.savedSetups, only while the paywall is enabled) it offers to replace a preset, next
 * to the upgrade.
 */
import { useEffect, useId, useState } from "react";
import { Button, LockBadge, Sheet, useSnackbar } from "@/components/ui";
import { openPaywall } from "@/lib/entitlements/paywall";
import { limit } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { t, tp } from "@/lib/i18n";
import "@/lib/i18n/scoped/setups";
import {
  MAX_SETUP_NAME,
  cleanSetupName,
  createSetup,
  listSetups,
  updateSetup,
  type SavedSetup,
  type SetupDraft,
} from "@/lib/setups";

export interface SaveSetupSheetProps {
  open: boolean;
  onClose: () => void;
  draft: SetupDraft | null;
  /** Suggested name for a new preset ("<first names> · <game type>"). */
  suggestion: string;
  /** The preset this setup or game came from: offers "Update '<name>'". */
  source?: SavedSetup | null;
  onSaved?: (setup: SavedSetup, mode: "new" | "update") => void;
}

export function SaveSetupSheet(props: SaveSetupSheetProps) {
  if (!props.open) return null;
  // Keyed so the name starts from the suggestion (or the source's name) each time it opens.
  return <SaveSetupForm key={props.source?.id ?? "new"} {...props} />;
}

function SaveSetupForm({ onClose, draft, suggestion, source, onSaved }: SaveSetupSheetProps) {
  const inputId = useId();
  const [name, setName] = useState(() => source?.name ?? suggestion);
  const [busy, setBusy] = useState(false);
  const [setups, setSetups] = useState<SavedSetup[] | null>(null);
  const show = useSnackbar((s) => s.show);
  const max = useEntitlements((s) => limit(s, "savedSetups"));

  useEffect(() => {
    let alive = true;
    listSetups()
      .catch(() => [])
      .then((list) => alive && setSetups(list));
    return () => {
      alive = false;
    };
  }, []);

  const clean = cleanSetupName(name);
  const full = setups !== null && setups.length >= max;

  /** Save as a new preset, or over `target`. */
  const save = async (target?: SavedSetup) => {
    if (!draft || busy || !clean) return;
    setBusy(true);
    try {
      const saved = target
        ? await updateSetup(target.id, draft, { name: clean })
        : await createSetup(clean, draft);
      show({
        message: t(
          target?.id === source?.id && target ? "setups.save.updated" : "setups.save.saved",
          {
            name: saved.name,
          },
        ),
      });
      onSaved?.(saved, target ? "update" : "new");
      onClose();
    } catch (e) {
      console.warn("[setups] save failed", e);
      show({ message: t("setups.save.failed") });
    } finally {
      setBusy(false);
    }
  };

  /** Close first, then open the paywall (one overlay swap, D-043). */
  const upgrade = () => {
    onClose();
    openPaywall("savedSetupsUnlimited");
  };

  const button = { size: "lg", block: true, disabled: busy || !clean } as const;
  const replaceable = full && !source ? (setups ?? []) : [];

  return (
    <Sheet open onClose={onClose} title={t("setups.save.action")} testId="setup-save-sheet">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (source) void save(source);
          else if (!full) void save();
        }}
      >
        <p className="text-sm text-fg-muted">{t("setups.save.hint")}</p>
        <div className="flex flex-col gap-1">
          <label htmlFor={inputId} className="text-sm font-medium">
            {t("setups.save.name")}
          </label>
          <input
            id={inputId}
            type="text"
            value={name}
            maxLength={MAX_SETUP_NAME}
            autoComplete="off"
            data-testid="setup-save-name"
            onChange={(e) => setName(e.target.value)}
            className="min-h-12 w-full rounded-xl bg-surface-2 px-3 text-lg text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>
        <div className="flex flex-col gap-2">
          {source && (
            <Button type="submit" variant="primary" data-testid="setup-save-update" {...button}>
              <span className="truncate">{t("setups.save.update", { name: source.name })}</span>
            </Button>
          )}
          {replaceable.length > 0 && (
            <p className="text-sm" data-testid="setup-save-full">
              {tp("setups.save.full", max)}
            </p>
          )}
          {replaceable.map((s, i) => (
            <Button
              key={s.id}
              variant={i === 0 ? "primary" : "secondary"}
              data-testid={`setup-save-replace-${i}`}
              onClick={() => void save(s)}
              {...button}
            >
              <span className="truncate">{t("setups.save.replace", { name: s.name })}</span>
            </Button>
          ))}
          {full ? (
            <Button
              size="lg"
              block
              icon={<LockBadge />}
              onClick={upgrade}
              data-testid="setup-save-upgrade"
            >
              {t(source ? "setups.save.asNew" : "setups.save.upgrade")}
            </Button>
          ) : (
            <Button
              type={source ? "button" : "submit"}
              variant={source ? "secondary" : "primary"}
              data-testid="setup-save-new"
              onClick={source ? () => void save() : undefined}
              {...button}
              disabled={busy || !clean || setups === null}
            >
              {source ? t("setups.save.asNew") : t("common.save")}
            </Button>
          )}
        </div>
      </form>
    </Sheet>
  );
}
