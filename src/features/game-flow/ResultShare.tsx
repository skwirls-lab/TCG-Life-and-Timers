"use client";
/** "Share result" on the end-of-game screen; the card itself loads when it is tapped. */
import type { Game } from "@/engine";
import { ShareResultButton } from "@/features/share-card";

export function ResultShare({ game }: { game: Game }) {
  return <ShareResultButton game={game} block />;
}
