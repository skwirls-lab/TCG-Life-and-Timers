"use client";
/**
 * The install guide's entry points. `LauncherInstallEntry`: a compact "Install TCGTempo" button on
 * the launcher, shown only while the app is NOT running installed (display-mode standalone /
 * fullscreen, or iOS `navigator.standalone`) and not just installed. `InstallGuide`: the lazily
 * loaded sheet (its chunk is fetched on first open), also opened from Settings → Install app.
 * The post-game install offer (InstallPromptHost, PWA-003) is separate and unchanged.
 */
import { Download } from "lucide-react";
import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { useMounted } from "@/features/consent/useMounted";
import { isStandalone } from "@/lib/device/fullscreen";
import { tInstall } from "@/lib/i18n/installGuide";
import { subscribeInstall, wasInstalled } from "./installEvents";

const InstallGuideSheet = lazy(() => import("./InstallGuideSheet"));

/** The guide sheet; its chunk loads the first time it opens. */
export function InstallGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <InstallGuideSheet open={open} onClose={onClose} />
    </Suspense>
  );
}

function runningInstalled(): boolean {
  return isStandalone(
    window.matchMedia.bind(window),
    navigator as Navigator & { standalone?: boolean },
  );
}

export function LauncherInstallEntry() {
  const mounted = useMounted();
  const installed = useSyncExternalStore(subscribeInstall, wasInstalled, () => false);
  const [open, setOpen] = useState(false);
  if (!mounted || installed || runningInstalled()) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="launcher-install"
        aria-haspopup="dialog"
        className="inline-flex min-h-12 items-center gap-2 rounded-full px-4 text-sm text-fg-muted transition hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Download aria-hidden size={18} />
        {tInstall("installGuide.entry")}
      </button>
      <InstallGuide open={open} onClose={() => setOpen(false)} />
    </>
  );
}
