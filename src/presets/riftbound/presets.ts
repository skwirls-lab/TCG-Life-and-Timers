/**
 * Riftbound: League of Legends Trading Card Game. No life totals: players score points by holding
 * and conquering battlefields, and the first to the victory score wins.
 *
 * Values (checked December 2026; the publisher's pages were read through search excerpts):
 * - 8 points one against one and in free-for-all games with 3 or 4 players; 11 points in 2v2,
 *   where a team shares its points (Quick Start Guide, Core Rules, playriftbound.com).
 * - Best-of-three rounds: 60 minutes, then 3 more turns (Tournament Rules, January 2026 update and
 *   later; round length from the official event listings).
 * - XP (Unleashed and later sets) stays with the player and has no maximum.
 *
 * Teams share one total, so the 2v2 game type uses one tile per team; passing the turn then
 * alternates between the teams, as the turn order does.
 */
import type { Preset } from "../../engine";
import { MIN, primary, tally, timer } from "../builders";

export const RIFTBOUND = { points: "riftbound.points", xp: "riftbound.xp" } as const;

const GAME = "Riftbound: League of Legends TCG";
const RULES_URL = "https://playriftbound.com/en-us/rules-hub/";

const points = (toWin: number) =>
  primary({ id: RIFTBOUND.points, name: "Points", icon: "flag", category: "score" }, 0, "up", {
    holdStep: 1,
    verify: true,
    threshold: { comparator: ">=", value: toWin, outcome: "win" },
    description: "Points from holding and conquering battlefields.",
  });

const xp = () =>
  tally(
    { id: RIFTBOUND.xp, name: "XP", icon: "exp", category: "resource" },
    { description: "Experience from cards that grant it. Kept until it is spent." },
  );

export const riftbound: Preset = {
  id: "riftbound.standard",
  version: 1,
  name: "Riftbound",
  game: GAME,
  format: "1v1 / Free-for-all",
  description: "Score at battlefields; the first to 8 points wins. 2 to 4 players.",
  rulesSummary:
    "Win at 8 points, as long as nobody else has as many. Free-for-all games with 3 or 4 players also go to 8.",
  rulesUrl: RULES_URL,
  minPlayers: 2,
  maxPlayers: 4,
  defaultPlayers: 2,
  counters: [points(8), xp()],
  capabilities: [],
  defaults: {
    timer: timer({ match: { totalMs: 60 * MIN, extraTurns: 3 } }),
    firstPlayerRule: "random",
    options: { turnTracking: true },
  },
  builtIn: true,
};

export const riftboundTeams: Preset = {
  id: "riftbound.2v2",
  version: 1,
  name: "Riftbound 2v2",
  game: GAME,
  format: "2v2",
  description: "Two teams, one tile per team; the first team to 11 points wins.",
  rulesSummary: "Teammates share their points. The first team to 11 points wins.",
  rulesUrl: RULES_URL,
  minPlayers: 2,
  maxPlayers: 2,
  defaultPlayers: 2,
  counters: [points(11), xp()],
  capabilities: [],
  defaults: { timer: timer(), firstPlayerRule: "random" },
  builtIn: true,
};

export const RIFTBOUND_PRESETS: Preset[] = [riftbound, riftboundTeams];
