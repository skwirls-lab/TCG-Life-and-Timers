/**
 * The shareable result card (owner review, feature 9): what it says, from a game record. Pure;
 * ./draw.ts paints it. Only names, colours and numbers: never card art or photos (the artist's
 * credit and licence don't travel with a picture of the table).
 */
import type { Game } from "@/engine";
import { buildRecord } from "@/lib/records/build";
import type { GameRecord, RecordPlayer } from "@/lib/records/types";
import { durationText } from "@/features/history-past/format";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/share";

export interface CardPlayer {
  name: string;
  /** Commander(s), else the deck's name; "" when neither is known. */
  deck: string;
  color: string;
  /** Final value of the main counter; null for a game that came without it. */
  value: number | null;
  winner: boolean;
  /** Knocked out (or conceded), and not one of those who drew: shown dimmed. */
  out: boolean;
}

export interface CardData {
  /** "Winner", "Winners", "Result". */
  label: string;
  /** Who won, or "Draw". */
  headline: string;
  /** What the only winner played. */
  subline: string;
  /** Background glow: the winner's colour, or the brand's. */
  tint: string | null;
  /** "Commander". */
  gameType: string;
  /** What the numbers in the list are ("Life"). */
  counter: string;
  players: CardPlayer[];
  /** "1 h 12 min", "14 turns", "Dec 24, 2026". */
  facts: string[];
}

const deckOf = (p: RecordPlayer) => p.commanders.filter(Boolean).join(" / ") || p.deckName || "";

const dateOf = (at: number) =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function cardFromRecord(r: GameRecord): CardData {
  const players = [...r.players].sort(
    (a, b) =>
      Number(b.winner) - Number(a.winner) ||
      (a.place ?? 99) - (b.place ?? 99) ||
      a.seatIndex - b.seatIndex,
  );
  const winners = players.filter((p) => p.winner);
  const out = new Set(r.eliminations.map((e) => e.seatId));
  // A game that came from another device without its snapshot has names and a result only.
  const known = r.primaryCounterId !== "";
  return {
    label:
      winners.length === 0
        ? t("share.label.result")
        : t(winners.length > 1 ? "share.label.winners" : "share.label.winner"),
    headline:
      winners.map((p) => p.name).join(" & ") ||
      t(r.outcome === "draw" ? "share.draw" : "share.noWinner"),
    subline: winners.length === 1 ? deckOf(winners[0]!) : "",
    tint: winners[0]?.color ?? null,
    gameType: r.presetName,
    counter: r.primaryCounterName,
    players: players.map((p) => ({
      name: p.name,
      deck: deckOf(p),
      color: p.color,
      value: known ? p.primary : null,
      winner: p.winner,
      out: !p.winner && out.has(p.seatId) && !(r.outcome === "draw" && p.place === 1),
    })),
    facts: [
      ...(r.durationMs >= 1000 ? [durationText(r.durationMs)] : []),
      ...(r.turnTracking && r.turns > 1 ? [t("share.turns", { count: r.turns })] : []),
      dateOf(r.endedAt),
    ],
  };
}

/** A game on the board that isn't in the history (yet). */
export function cardFromGame(game: Game, now: number): CardData {
  return cardFromRecord(buildRecord(game, { now, decision: { kind: "auto" } }));
}

/** What the picture says, for someone who can't see it. */
export function cardText(c: CardData): string {
  return [
    `${c.label}: ${c.headline}${c.subline ? ` (${c.subline})` : ""}`,
    c.gameType,
    c.players.map((p) => (p.value === null ? p.name : `${p.name} ${p.value}`)).join(", "),
    ...c.facts,
  ].join(". ");
}

export function cardFileName(at: number): string {
  return `tcgtempo-result-${new Date(at).toISOString().slice(0, 10)}.png`;
}
