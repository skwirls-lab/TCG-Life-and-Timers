"use client";
/**
 * Launcher `/` (T1.12), most likely tap first: Resume (GAME-016), "Same as last game" with its
 * players (GAME-001), Presets (saved setups), New game → /setup; then small links to History,
 * Tools, Profiles and Settings.
 * Pro: a dismissible "Go Pro" card for free users, a "Pro" badge for Pro users.
 */
import { Dices, History, Pencil, Play, Plus, Settings, Users, Zap } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AppMark } from "@/components/brand/AppMark";
import { Button } from "@/components/ui";
import type { NewGameConfig } from "@/engine";
import { usePageBoot } from "@/features/app-effects/usePageBoot";
import { LauncherInstallEntry } from "@/features/install/InstallGuide";
import { LauncherProBadge, LauncherProCard } from "@/features/paywall/LauncherPro";
import { loadQuickStart } from "@/features/setup/gameConfig";
import { activeGame, startNewGame } from "@/features/setup/startGame";
import { SetupTiles } from "@/features/setups/SetupTiles";
import { isCloudConfigured } from "@/lib/firebase/config";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useGameStore } from "@/state/gameStore";
import { canResume, quickStartSummary, resumeSummary, whoPlays } from "./summary";
import { useNow } from "./useNow";

// Sign-in first (welcome + "Sign in to sync"): its own chunk, loaded only where cloud is configured.
const LauncherAccount = dynamic(() => import("@/features/welcome/LauncherAccount"), {
  ssr: false,
  // Same height as the sign-in entry, so the buttons below don't jump when it arrives.
  loading: () => <div className="min-h-12" />,
});

function NavLink({
  href,
  icon,
  label,
  testId,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  testId: string;
}) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl text-center text-sm leading-tight text-fg-muted transition hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span aria-hidden>{icon}</span>
      {label}
    </Link>
  );
}

export function Launcher() {
  usePageBoot();
  const router = useRouter();
  const game = useGameStore((s) => s.session?.game);
  const loadState = useGameStore((s) => s.loadState);
  const notice = useGameStore((s) => s.notice);
  const dismissNotice = useGameStore((s) => s.dismissNotice);
  const now = useNow();
  const [last, setLast] = useState<NewGameConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const cloud = isCloudConfigured();

  // What was really played last: the game as it is now, not as it was set up.
  useEffect(() => {
    if (loadState !== "loaded") return;
    let alive = true;
    loadQuickStart(game)
      .then((c) => alive && setLast(c))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [game, loadState]);

  const quickStart = async () => {
    if (!last || busy) return;
    setBusy(true);
    try {
      // null: the Who-won prompt was closed, so the current game stays (HIST-031)
      const config = (await loadQuickStart(await activeGame()).catch(() => null)) ?? last;
      if (await startNewGame(config)) router.push("/play");
    } finally {
      setBusy(false);
    }
  };

  const resumable = canResume(game) ? game : null;
  const summary = resumable ? resumeSummary(resumable, now) : null;
  const quick = last ? quickStartSummary(last) : null;

  return (
    // `safe-area` sets the padding shorthand (unlayered CSS beats Tailwind utilities), so the
    // insets go on a wrapper and the page's own padding on <main>.
    <div className="flex min-h-dvh flex-col safe-area">
      <main
        className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-4 py-8"
        data-testid="launcher"
      >
        <header className="flex flex-col items-center text-center" data-testid="launcher-brand">
          <AppMark size={64} className="mb-2" />
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-3xl font-semibold">{t("app.name")}</h1>
            <LauncherProBadge />
          </div>
          <p className="mt-1 text-fg-muted">{t("app.tagline")}</p>
        </header>

        {cloud && <LauncherAccount />}

        {notice === "corrupt" && (
          <div
            role="alert"
            data-testid="launcher-corrupt-notice"
            className="flex items-center gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3"
          >
            <p className="flex-1 text-sm">{t("engine.corruptNotice")}</p>
            <Button size="sm" variant="ghost" onClick={dismissNotice}>
              {t("common.close")}
            </Button>
          </div>
        )}

        {summary && (
          <Link
            href="/play"
            data-testid="launcher-resume"
            className="flex items-center gap-4 rounded-3xl bg-accent/15 p-5 ring-1 ring-accent/50 transition hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
              <Play aria-hidden />
            </span>
            <span className="flex flex-col">
              <span className="text-xl font-semibold">{t("shell.launcher.resume")}</span>
              <span className="text-sm text-fg-muted" data-testid="launcher-resume-summary">
                {t("shell.launcher.resumeSummary", {
                  preset: summary.presetName,
                  players: summary.players,
                  elapsed: summary.elapsed,
                })}
              </span>
            </span>
          </Link>
        )}

        {quick && (
          <div
            className={cn(
              "flex items-stretch overflow-hidden rounded-3xl",
              summary ? "bg-surface" : "bg-accent text-accent-fg",
            )}
          >
            <button
              type="button"
              onClick={() => void quickStart()}
              disabled={busy}
              data-testid="launcher-quick"
              className="flex min-w-0 flex-1 items-center gap-4 rounded-3xl p-5 pr-2 text-left transition active:scale-[0.99] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current disabled:opacity-40"
            >
              <span
                className={cn(
                  "flex size-12 shrink-0 items-center justify-center rounded-full",
                  summary ? "bg-surface-2 text-accent" : "bg-black/15",
                )}
              >
                <Zap aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-xl font-semibold">{t("shell.launcher.quickStart")}</span>
                <span className={cn("line-clamp-2 text-sm", summary && "text-fg-muted")}>
                  {t("shell.launcher.quickSummary", {
                    preset: quick.presetName,
                    who: whoPlays(quick),
                  })}
                </span>
              </span>
            </button>
            {/* Same people, another deck: the last game opened at its seats. */}
            <Link
              href="/setup?last=1"
              aria-label={t("shell.launcher.quickEdit")}
              title={t("shell.launcher.quickEdit")}
              data-testid="launcher-quick-edit"
              className="flex w-14 shrink-0 items-center justify-center rounded-3xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
            >
              <Pencil aria-hidden size={22} />
            </Link>
          </div>
        )}

        {/* Saved setups ("Presets"): one tap starts the usual pod (hidden when there are none). */}
        <SetupTiles played={last !== null} />

        <Button
          size="lg"
          variant={summary || quick ? "secondary" : "primary"}
          block
          icon={<Plus aria-hidden />}
          onClick={() => router.push("/setup")}
          data-testid="launcher-new"
        >
          {t("launcher.newGame")}
        </Button>

        <nav aria-label={t("shell.launcher.more")} className="flex gap-1">
          <NavLink
            href="/history"
            icon={<History size={22} />}
            label={t("shell.launcher.history")}
            testId="launcher-link-history"
          />
          <NavLink
            href="/tools"
            icon={<Dices size={22} />}
            label={t("shell.launcher.tools")}
            testId="launcher-link-tools"
          />
          <NavLink
            href="/profiles"
            icon={<Users size={22} />}
            label={t("shell.launcher.profiles")}
            testId="launcher-link-profiles"
          />
          <NavLink
            href="/settings"
            icon={<Settings size={22} />}
            label={t("shell.launcher.settings")}
            testId="launcher-link-settings"
          />
        </nav>
        {/* Pro: below the links, so its late arrival (after entitlement sync) never shifts them */}
        <LauncherProCard />
        {loadState === "loading" && (
          <p className="text-center text-sm text-fg-subtle" aria-live="polite">
            {t("shell.launcher.loading")}
          </p>
        )}
        {/* ART-005 / LEG-003: credits are one tap from the start screen */}
        <footer className="mt-auto flex flex-wrap items-center justify-center gap-x-2">
          {/* Install guide: only while not running installed (the sheet loads on tap) */}
          <LauncherInstallEntry />
          <Link
            href="/about"
            data-testid="launcher-link-about"
            className="inline-flex min-h-12 items-center px-4 text-sm text-fg-muted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t("shell.launcher.about")}
          </Link>
        </footer>
      </main>
    </div>
  );
}
