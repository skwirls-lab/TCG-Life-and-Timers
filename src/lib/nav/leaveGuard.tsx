"use client";
/**
 * "Leave without saving?" for every editor (game types, profiles, decks). While `dirty` is true,
 * each way out of the editor asks first: the header arrow, the brand mark, phone and browser Back
 * (through a history entry of its own, see backLevels.ts), and closing the tab.
 *
 * The editor calls `useLeaveGuard(dirty, { onSave })`; PageShell renders the question and routes
 * its arrow and its brand mark through `guardLeave`.
 */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { t } from "@/lib/i18n";
import { stepBack, useBackLevels } from "./backLevels";
import { useUpNavigation } from "./useUpNavigation";

interface GuardStore {
  /** The editor with unsaved changes, if any. `save` resolves false when it couldn't save. */
  guard: { save?: () => Promise<boolean> } | null;
  /** The question is up; this is what leaving would do. */
  asking: (() => void) | null;
  /** The player chose to leave: the editor may still be there for a moment. */
  left: boolean;
}

const useGuard = create<GuardStore>(() => ({ guard: null, asking: null, left: false }));

export const hasUnsavedChanges = (): boolean => useGuard.getState().guard !== null;

/** Do `leave` now, or after the player has said what to do with unsaved changes. */
export function guardLeave(leave: () => void): void {
  if (useGuard.getState().guard) useGuard.setState({ asking: leave });
  else leave();
}

export interface LeaveGuardOptions {
  /** Offers "Save" in the question. Resolve false when there is something to fix first. */
  onSave?: () => Promise<boolean>;
  /** Where Back goes from this page when there's no breadcrumb trail (as PageShell's backHref). */
  backHref?: string;
}

export function useLeaveGuard(dirty: boolean, { onSave, backHref }: LeaveGuardOptions = {}): void {
  const up = useUpNavigation(backHref);
  const save = useRef(onSave);
  useEffect(() => {
    save.current = onSave;
  }, [onSave]);
  const canSave = onSave !== undefined;

  useEffect(() => {
    if (!dirty) return;
    const guard: GuardStore["guard"] = canSave
      ? { save: () => save.current?.() ?? Promise.resolve(true) }
      : {};
    useGuard.setState({ guard, left: false });
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      if (useGuard.getState().guard === guard) useGuard.setState({ guard: null });
    };
  }, [dirty, canSave]);

  // The entry phone Back lands on. While the question is up it isn't needed: the sheet has one.
  const busy = useGuard((s) => s.asking !== null || s.left);
  useBackLevels(
    "unsaved",
    dirty && !busy ? 1 : 0,
    () => guardLeave(() => (stepBack() ? undefined : up())),
    { silent: true },
  );
}

/** The question itself (rendered once per page, by PageShell). */
export function LeaveGuardDialog() {
  const leave = useGuard((s) => s.asking);
  const save = useGuard((s) => s.guard?.save);
  const stay = () => useGuard.setState({ asking: null });
  const go = () => {
    useGuard.setState({ asking: null, guard: null, left: true });
    leave?.();
  };
  // Never left over for the next page.
  useEffect(() => () => useGuard.setState({ asking: null }), []);
  if (!leave) return null;
  return (
    <Sheet open onClose={stay} title={t("leave.title")} testId="leave-guard">
      <p className="pb-4 text-fg-muted">{t("leave.body")}</p>
      <div className="flex flex-col gap-2">
        {save && (
          <Button
            variant="primary"
            size="lg"
            block
            data-testid="leave-guard-save"
            onClick={() => void save().then((ok) => (ok ? go() : stay()))}
          >
            {t("common.save")}
          </Button>
        )}
        <Button
          variant={save ? "secondary" : "primary"}
          size="lg"
          block
          onClick={stay}
          data-testid="leave-guard-stay"
        >
          {t("leave.stay")}
        </Button>
        <Button variant="danger" size="lg" block onClick={go} data-testid="leave-guard-leave">
          {t("leave.leave")}
        </Button>
      </div>
    </Sheet>
  );
}
