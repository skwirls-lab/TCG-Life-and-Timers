"use client";
/**
 * Install guide sheet: platform-specific steps to install the PWA (iPhone/iPad Safari, other iOS
 * browsers, Android, desktop). When the browser has offered `beforeinstallprompt`, a one-tap
 * Install button comes first. Lazily loaded by the launcher entry and Settings → Install app.
 */
import { Download, Share, SquarePlus } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { Button, Sheet } from "@/components/ui";
import { tInstall, type InstallGuideKey } from "@/lib/i18n/installGuide";
import {
  deferredInstallPrompt,
  promptInstall,
  subscribeInstall,
  wasInstalled,
} from "./installEvents";
import { installPlatform, type InstallPlatform } from "./platform";

export interface InstallGuideSheetProps {
  open: boolean;
  onClose: () => void;
}

const STEPS: Record<InstallPlatform, InstallGuideKey[]> = {
  iosSafari: [
    "installGuide.iosSafari.step1",
    "installGuide.iosSafari.step2",
    "installGuide.iosSafari.step3",
  ],
  iosOther: [
    "installGuide.iosOther.step1",
    "installGuide.iosOther.step2",
    "installGuide.iosOther.step3",
  ],
  android: [
    "installGuide.android.step1",
    "installGuide.android.step2",
    "installGuide.android.step3",
  ],
  desktop: ["installGuide.desktop.step1", "installGuide.desktop.step2"],
};

function stepIcon(platform: InstallPlatform, i: number): ReactNode {
  const cls = "shrink-0 text-accent";
  if (platform === "iosSafari" && i === 0) return <Share aria-hidden size={24} className={cls} />;
  if (platform === "iosSafari" && i === 1)
    return <SquarePlus aria-hidden size={24} className={cls} />;
  return (
    <span aria-hidden className="w-6 shrink-0 text-center text-lg font-bold text-accent">
      {i + 1}
    </span>
  );
}

export default function InstallGuideSheet({ open, onClose }: InstallGuideSheetProps) {
  const hasPrompt = useSyncExternalStore(
    subscribeInstall,
    () => deferredInstallPrompt() !== null,
    () => false,
  );
  const installed = useSyncExternalStore(subscribeInstall, wasInstalled, () => false);
  const platform =
    typeof navigator === "undefined"
      ? "desktop"
      : installPlatform(navigator.userAgent, navigator.maxTouchPoints);
  const steps = STEPS[platform];

  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === "accepted") onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tInstall("installGuide.title")}
      testId="install-guide"
    >
      <div
        className="flex flex-col gap-4 pb-2"
        data-testid="install-guide-body"
        data-platform={platform}
      >
        {installed ? (
          <p role="status" data-testid="install-guide-installed">
            {tInstall("installGuide.installed")}
          </p>
        ) : (
          <>
            <p className="text-fg-muted">{tInstall("installGuide.intro")}</p>
            {hasPrompt && (
              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  block
                  icon={<Download aria-hidden size={20} />}
                  onClick={() => void install()}
                  data-testid="install-guide-install"
                >
                  {tInstall("installGuide.oneTap")}
                </Button>
                <p className="text-sm text-fg-muted">{tInstall("installGuide.oneTapHint")}</p>
                <p className="text-sm">{tInstall("installGuide.orManual")}</p>
              </div>
            )}
            {platform === "iosOther" && (
              <p className="font-semibold" data-testid="install-guide-safari-note">
                {tInstall("installGuide.iosOther.note")}
              </p>
            )}
            <ol className="flex flex-col gap-3" data-testid="install-guide-steps">
              {steps.map((key, i) => (
                <li key={key} className="flex items-center gap-3">
                  {stepIcon(platform, i)}
                  <span>{tInstall(key)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
        <Button variant="outline" block onClick={onClose} data-testid="install-guide-done">
          {tInstall("installGuide.done")}
        </Button>
      </div>
    </Sheet>
  );
}
