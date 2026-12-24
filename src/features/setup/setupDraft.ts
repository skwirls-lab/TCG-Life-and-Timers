"use client";
/**
 * The setup being filled in, kept in sessionStorage so a reload (or the browser throwing the tab
 * away while someone shuffles) and a detour to another page don't lose typed names: the page
 * comes back on the same step. A fresh "New game" always starts clean, and starting the game ends
 * the draft.
 */
import type { Preset } from "@/engine";
import type { SavedSetup, SetupDraft as SetupSnapshot } from "@/lib/setups";
import type { SetupState } from "./setupModel";

/** The preset ("saved setup") this setup was opened from, and what it looked like then. */
export interface SetupSource {
  setup: SavedSetup;
  baseline: SetupSnapshot;
}

export interface WizardDraft {
  /** Page address it belongs to (`/setup?setup=…` is another setup than `/setup`). */
  href: string;
  /** Steps gone through, the current one last. */
  path: number[];
  state: SetupState;
  preset: Preset;
  source: SetupSource | null;
}

const KEY = "tcg.setup.draft.v1";
/** useBackLevels key: the wizard's history entries are `setup.1`, `setup.2`… */
export const SETUP_LEVELS = "setup";

const here = () => location.pathname + location.search;

/** Only the first setup after a reload of this very page continues where it was. */
let documentUsed = false;

function reloadedHere(): boolean {
  if (documentUsed) return false;
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    return nav.type !== "navigate" && new URL(nav.name).pathname === location.pathname;
  } catch {
    return false;
  }
}

/** Back (or a reload) landed on one of the wizard's own steps. */
function onOwnStep(): boolean {
  const { overlays } = (history.state ?? {}) as { overlays?: unknown };
  return (
    Array.isArray(overlays) && overlays.some((id) => String(id).startsWith(`${SETUP_LEVELS}.`))
  );
}

/** The draft to continue, or null for a fresh setup. */
export function readSetupDraft(): WizardDraft | null {
  if (!onOwnStep() && !reloadedHere()) return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as WizardDraft | null;
    return draft?.href === here() && draft.path.length > 0 && draft.state.seats.length > 0
      ? draft
      : null;
  } catch {
    return null; // no storage, or something unreadable: start clean
  }
}

export function saveSetupDraft(draft: Omit<WizardDraft, "href">): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...draft, href: here() }));
  } catch {
    /* storage unavailable or full: the setup still works, it just doesn't survive a reload */
  }
}

/** The game started, or this setup was left for good. */
export function clearSetupDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

/** Call when the wizard closes: opening it again in the same tab is a new setup. */
export function leaveSetupDraft(): void {
  documentUsed = true;
}
