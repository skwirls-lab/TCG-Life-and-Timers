"use client";
/**
 * T1.18 /history: Current game | Past games (PRD §12). Opens on the game in progress; without one
 * (none, or the last one has ended) on the past games.
 */
import { useState } from "react";
import { PageShell, Segmented } from "@/components/ui";
import { useGameBootstrap } from "@/features/tools/hooks";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/history";
import { useGameStore } from "@/state/gameStore";
import { CurrentGamePanel } from "./CurrentGamePanel";
import { PastGamesPanel } from "./PastGamesSlot";

type Segment = "current" | "past";

export function HistoryPage() {
  useGameBootstrap();
  const [picked, setPicked] = useState<Segment | null>(null);
  const known = useGameStore((s) => s.session !== null || s.loadState === "loaded");
  const playing = useGameStore((s) => s.session !== null && s.session.game.status !== "ended");
  // Decided once: a game that ends (or an undo) while this page is open doesn't switch the tab.
  if (picked === null && known) setPicked(playing ? "current" : "past");
  const segment = picked ?? "current";
  return (
    <PageShell title={t("history.title")} backHref="/play" testId="history-page">
      <div className="mt-3">
        <Segmented
          label={t("history.segments")}
          value={segment}
          onChange={setPicked}
          testId="history-segment"
          options={[
            { value: "current", label: t("history.current") },
            { value: "past", label: t("history.past") },
          ]}
        />
      </div>
      <div
        role="tabpanel"
        aria-label={t(segment === "current" ? "history.current" : "history.past")}
      >
        {known && (segment === "current" ? <CurrentGamePanel /> : <PastGamesPanel />)}
      </div>
    </PageShell>
  );
}
