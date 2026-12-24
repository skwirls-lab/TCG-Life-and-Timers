/** The five things Pro is about (PAY-004), in plain words; the full table is one tap further. */
import { ChartColumn, History, LayoutGrid, Layers, Users, type LucideIcon } from "lucide-react";
import { FREE_LIMITS, type ProFeature } from "@/lib/entitlements/features";
import type { MessageKey } from "@/lib/i18n";
import "@/lib/i18n/scoped/pay";

export interface Benefit {
  id: string;
  icon: LucideIcon;
  title: MessageKey;
  body: MessageKey;
  /** The free limits the text names, so it can't drift from what the app does. */
  vars?: Record<string, number>;
  /** Marked when one of these opened the paywall. */
  features: readonly ProFeature[];
}

export const BENEFITS: readonly Benefit[] = [
  {
    id: "history",
    icon: History,
    title: "pay.benefit.history",
    body: "pay.benefit.history.body",
    vars: { free: FREE_LIMITS.historyVisibleGames },
    features: ["historyFull", "historySync", "historyExport"],
  },
  {
    id: "stats",
    icon: ChartColumn,
    title: "pay.benefit.stats",
    body: "pay.benefit.stats.body",
    features: ["historyPlayerDetail", "historyDecks", "historyInsightsFull", "historyFiltersAll"],
  },
  {
    id: "players",
    icon: Users,
    title: "pay.benefit.players",
    body: "pay.benefit.players.body",
    vars: {
      profiles: FREE_LIMITS.profiles,
      decks: FREE_LIMITS.decksPerProfile,
      presets: FREE_LIMITS.savedSetups,
    },
    features: ["profilesUnlimited", "savedSetupsUnlimited"],
  },
  {
    id: "gameTypes",
    icon: Layers,
    title: "pay.benefit.gameTypes",
    body: "pay.benefit.gameTypes.body",
    vars: { free: FREE_LIMITS.customPresets },
    features: ["customPresetsUnlimited", "presetShareLinks"],
  },
  {
    id: "bigTables",
    icon: LayoutGrid,
    title: "pay.benefit.bigTables",
    body: "pay.benefit.bigTables.body",
    features: ["players7to8"],
  },
];
