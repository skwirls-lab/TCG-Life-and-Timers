/**
 * Pro feature registry (PRD §17.2, ARCH-008, PAY-001).
 * Every gated capability is listed here; UI asks `can(feature)` and never checks tiers directly.
 */
export const PRO_FEATURES = [
  "players7to8",
  "customPresetsUnlimited",
  "savedSetupsUnlimited", // saved setups, shown as "Presets" (free: 1)
  "presetShareLinks",
  "profilesUnlimited",
  "historyFull", // open games beyond the most recent ones (FREE_LIMITS.historyVisibleGames)
  "historyPlayerDetail",
  "historyDecks",
  "historyInsightsFull",
  "historyFiltersAll",
  "historyExport",
  "historySync",
  "cloudArtExtended",
] as const;

export type ProFeature = (typeof PRO_FEATURES)[number];

/** Numeric limits for free users (PRD §17.2). */
export const FREE_LIMITS = {
  customPresets: 1,
  /** Saved setups ("Presets" in the UI). */
  savedSetups: 1,
  profiles: 4,
  decksPerProfile: 1,
  historyVisibleGames: 5,
  cloudArtImages: 5,
  decksPreview: 3,
} as const;

export const PRO_LIMITS = {
  cloudArtImages: 200,
} as const;

/** Largest free player count (7–8 players are Pro, §17.2); matches setup's FREE_MAX_PLAYERS. */
export const FREE_MAX_PLAYERS = 6;
