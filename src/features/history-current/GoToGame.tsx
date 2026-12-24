"use client";
/** What to do about an empty history: back to the game in progress, or start one. */
import Link from "next/link";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/history";
import { useGameStore } from "@/state/gameStore";

export function GoToGame() {
  const playing = useGameStore((s) => s.session !== null && s.session.game.status !== "ended");
  return (
    <Link
      href={playing ? "/play" : "/setup"}
      className="mt-2 inline-flex min-h-12 items-center rounded-xl bg-accent px-6 font-medium text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      data-testid="history-go"
    >
      {t(playing ? "history.backToGame" : "history.newGame")}
    </Link>
  );
}
