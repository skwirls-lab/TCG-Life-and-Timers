/**
 * Settings registry (T1.14, SET-001, SET-010..015, PRD §13.1).
 *
 * Every row of the Settings page is a typed `SettingDef`. Rows are generated from the active
 * preset's data (capabilities / counters) via `visibleIf`, never per game (ARCH-003).
 *
 * The page stays short: what a table changes now and then is a plain row; the rest is `advanced`
 * (behind the section's "Advanced" button, and found by the search). A setting that was taken off
 * the page keeps working: `retired` rows come back under Advanced while their stored value isn't
 * the default, so nobody is stuck with it.
 *
 * Scopes (§13.1): 'game' rows edit a `GameDraft` (the active game, or the next game's preset
 * defaults when no game is active); 'presetDefault' rows are the SET-012 save/restore actions;
 * 'app' rows patch AppSettings.
 *
 * Extending (e.g. the TIMER-UI lane, section C): call `registerSettings([...defs])` from a module
 * imported by the settings page, or add rows here. A def with an existing id replaces it, so the
 * placeholder `timer.mode` row can be swapped for the real one. Order = registration order within
 * a section; use `order` to position rows explicitly.
 */
import type {
  GameOptions,
  Preset,
  Game,
  AutoKOMode,
  FirstPlayerRule,
  TurnOrder,
  TimerConfig,
} from "@/engine";
import { defaultStart, FIRST_PLAYER_RULES, primaryCounter } from "@/engine";
import type { ProFeature } from "@/lib/entitlements/features";
import { hasKey, t, type MessageKey } from "@/lib/i18n";
import "@/lib/i18n/scoped/timerSettings";
import "@/lib/i18n/scoped/gameFlow";
import "@/lib/i18n/scoped/settings";
import "@/lib/i18n/scoped/profiles";
import type { AppSettings, SettingsPatch } from "@/state/settingsStore";
import { playerChoices } from "@/features/setup/setupModel";
import { perSeatChips } from "@/presets";
import { setOrOmit, type GameDraft } from "./draft";
import { layoutVariantsFor, normalizeLayoutId } from "./layoutVariants";

export type SettingScope = "game" | "presetDefault" | "app";
export const SECTIONS = ["A", "B", "C", "D", "E", "G", "H"] as const;
export type SectionId = (typeof SECTIONS)[number];

export const SECTION_TITLES: Record<SectionId, MessageKey> = {
  A: "shell.settings.section.A",
  B: "shell.settings.section.B",
  C: "shell.settings.section.C",
  D: "shell.settings.section.D",
  E: "shell.settings.section.E",
  G: "shell.settings.section.G",
  H: "shell.settings.section.H",
};

/** `/settings#clock` opens the page at that section (links from the board and from Setup). */
export const SECTION_ANCHORS: Record<SectionId, string> = {
  A: "game",
  B: "gameplay",
  C: "clock",
  D: "appearance",
  E: "touch",
  G: "data",
  H: "help",
};

export interface DeviceEnv {
  haptics: boolean;
  fullscreen: boolean;
  standalone: boolean;
}

export interface SettingsContext {
  preset: Preset;
  /** The active game; null → game-scope rows edit the next game's defaults. */
  game: Game | null;
  draft: GameDraft;
  app: AppSettings;
  env: DeviceEnv;
  can: (feature: ProFeature) => boolean;
  /** Installed app version (section H). */
  version: string;
  /** Signed in with Google (the Account row says so). */
  signedIn: boolean;
}

export type SettingValue = string | number | boolean;

export interface ChoiceOption {
  value: string | number;
  label: string;
  disabled?: boolean;
  /** Pro-locked (shows a LockBadge). */
  locked?: boolean;
  /** PAY (T7.1): the feature highlighted in the paywall when a locked option is tapped. */
  lockFeature?: ProFeature;
}

export type PreviewSpec =
  | { type: "layout"; players: number; id: string }
  | { type: "card"; kind: AppSettings["cardLayout"] };

export type SubPageId =
  "seats" | "perSeatStart" | "thresholds" | "counters" | "warnings" | "seatTimes";
export type ActionId = "saveDefaults" | "restoreDefaults" | "clearImageCache" | "share" | "install";

export type SettingControl =
  | { kind: "toggle" }
  | { kind: "select"; options: (ctx: SettingsContext) => ChoiceOption[] }
  | {
      kind: "thumbnails";
      options: (ctx: SettingsContext) => (ChoiceOption & { preview: PreviewSpec })[];
    }
  /** Starting <primary>: preset.quickStartValues + a Custom keypad. */
  | { kind: "startValue" }
  /** Preset picker row (value on the right; opens the grouped picker). */
  | { kind: "preset" }
  | { kind: "subpage"; page: SubPageId }
  | { kind: "link"; href: string }
  | { kind: "action"; action: ActionId };

/**
 * What a row's `set` asks for. 'timer' (§13.1-C, D-055): a timer config patch — applied to the
 * active game (TIMER_SET_CONFIG, or the restart confirm), or to the next game's defaults.
 */
export type SettingChange =
  | { kind: "app"; patch: SettingsPatch }
  | { kind: "game"; draft: GameDraft }
  | { kind: "timer"; patch: Partial<TimerConfig> };

export interface SettingDef {
  id: string;
  scope: SettingScope;
  section: SectionId;
  control: SettingControl;
  /** Position within the section (lower first; default = registration order × 10). */
  order?: number;
  /** Rarely needed: behind the section's "Advanced" button (may depend on the device). */
  advanced?: boolean | ((ctx: SettingsContext) => boolean);
  /** No longer offered: only shown (under Advanced) while the stored value isn't `default`. */
  retired?: boolean;
  /** SET-011: changing it resets the game (confirm first). */
  structural?: boolean;
  /** Default value (documentation + reset); app rows mirror defaultAppSettings(). */
  default?: SettingValue;
  titleKey: MessageKey;
  titleVars?: (ctx: SettingsContext) => Record<string, string | number>;
  subtitleKey: MessageKey;
  subtitleVars?: (ctx: SettingsContext) => Record<string, string | number>;
  /** SET-015 "?" help popover. */
  helpKey?: MessageKey;
  /** Row applies to this preset/game (SET-010). Default: always. */
  visibleIf?: (preset: Preset, game: Game | null, ctx: SettingsContext) => boolean;
  /** Disabled reason (badge text key, e.g. "Not supported on this device"), or null. */
  disabledIf?: (ctx: SettingsContext) => MessageKey | null;
  /** Current value (control-specific). */
  get?: (ctx: SettingsContext) => SettingValue;
  set?: (ctx: SettingsContext, value: SettingValue) => SettingChange;
}

// ---------------------------------------------------------------------------------------------
// Data-driven predicates (ARCH-003)
// ---------------------------------------------------------------------------------------------

export function thresholdCounters(preset: Preset) {
  return preset.counters.filter(
    (c) =>
      c.threshold &&
      c.kind === "number" &&
      (c.scope === "player" || c.scope === "playerVsOpponent"),
  );
}

export function hasThresholds(preset: Preset): boolean {
  return thresholdCounters(preset).length > 0;
}

export function hasOptionalCounters(preset: Preset): boolean {
  return preset.counters.some((c) => !c.isPrimary);
}

/** Commander damage → life link (CMD-004). */
export function hasOptionalLifeLink(preset: Preset): boolean {
  return preset.counters.some((c) => c.linkedTo?.optional);
}

export function hasCommanderDamage(preset: Preset): boolean {
  return (
    preset.capabilities.includes("commanderDamage") ||
    preset.counters.some((c) => c.scope === "playerVsOpponent")
  );
}

export function hasPerTurnCounters(preset: Preset): boolean {
  return preset.counters.some((c) => c.resetOnTurnPass);
}

/** PRE-013: per-seat start (capability perSeatStart) or threshold (`perSeatOverride`) values. */
export function hasPerSeatOverrides(preset: Preset): boolean {
  return perSeatChips(preset) !== undefined;
}

/** "life, poison, or commander damage" from the preset's thresholds (Auto-KO subtitle). */
export function thresholdSourceList(preset: Preset): string {
  const names = thresholdCounters(preset).map((c) => c.name.toLocaleLowerCase());
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return t("shell.list.two", { a: names[0]!, b: names[1]! });
  return t("shell.list.many", { items: names.slice(0, -1).join(", "), last: names.at(-1)! });
}

// ---------------------------------------------------------------------------------------------
// Row builders
// ---------------------------------------------------------------------------------------------

type AppKey = Exclude<keyof AppSettings, "sounds">;

function appGet(key: AppKey) {
  return (ctx: SettingsContext) => ctx.app[key] as SettingValue;
}

function appSet(key: AppKey) {
  return (_ctx: SettingsContext, value: SettingValue): SettingChange => appPatch(key, value);
}

function appRow(
  key: AppKey,
  section: SectionId,
  control: SettingControl,
  extra: Partial<SettingDef> = {},
): SettingDef {
  return {
    id: key,
    scope: "app",
    section,
    control,
    titleKey: `shell.settings.${key}.title` as MessageKey,
    subtitleKey: `shell.settings.${key}.subtitle` as MessageKey,
    get: appGet(key),
    set: appSet(key),
    ...extra,
  };
}

function withOption<K extends keyof GameOptions>(
  ctx: SettingsContext,
  key: K,
  value: GameOptions[K],
): SettingChange {
  return { kind: "game", draft: { ...ctx.draft, options: { ...ctx.draft.options, [key]: value } } };
}

function optionRow(
  key: keyof GameOptions,
  section: SectionId,
  control: SettingControl,
  extra: Partial<SettingDef> = {},
): SettingDef {
  return {
    id: key,
    scope: "game",
    section,
    control,
    titleKey: `shell.settings.${key}.title` as MessageKey,
    subtitleKey: `shell.settings.${key}.subtitle` as MessageKey,
    get: (ctx) => ctx.draft.options[key] as SettingValue,
    set: (ctx, v) => withOption(ctx, key, v as never),
    ...extra,
  };
}

const volumeOf = (app: AppSettings) => Math.round(app.sounds.volume * 100);

/** "Hold speed" → the stored delay before a hold starts and the pace it repeats at. */
export const HOLD_SPEEDS = {
  slow: { holdDelayMs: 700, holdRepeat: "slow" },
  normal: { holdDelayMs: 500, holdRepeat: "normal" },
  fast: { holdDelayMs: 300, holdRepeat: "fast" },
} as const satisfies Record<string, Pick<AppSettings, "holdDelayMs" | "holdRepeat">>;

/** "custom": a pair stored when these were two settings; it keeps working until changed. */
export function holdSpeed(
  app: Pick<AppSettings, "holdDelayMs" | "holdRepeat">,
): keyof typeof HOLD_SPEEDS | "custom" {
  const hit = (["slow", "normal", "fast"] as const).find(
    (k) =>
      HOLD_SPEEDS[k].holdDelayMs === app.holdDelayMs &&
      HOLD_SPEEDS[k].holdRepeat === app.holdRepeat,
  );
  return hit ?? "custom";
}

/** Dice animations turned off with the setting that had its own row, other motion left on. */
const diceOnly = (ctx: SettingsContext) =>
  !ctx.app.diceAnimations && ctx.app.reduceMotion !== "always";

const appPatch = (key: AppKey, value: SettingValue): SettingChange => ({
  kind: "app",
  patch: { [key]: value } as SettingsPatch,
});

function opts(
  values: readonly (string | number)[],
  prefix: string,
): (ctx: SettingsContext) => ChoiceOption[] {
  return () => values.map((v) => ({ value: v, label: t(`${prefix}.${v}` as MessageKey) }));
}

const SOON: MessageKey = "shell.settings.badge.soon";
const UNSUPPORTED: MessageKey = "shell.settings.badge.unsupported";

/** Routes that exist in this build (G rows link to them; others render disabled "coming soon"). */
export const AVAILABLE_ROUTES: readonly string[] = [
  "/profiles",
  "/history",
  "/builder",
  "/account",
  "/feedback",
  "/images",
  "/about",
  "/pro", // PAY (T7.4)
  "/whats-new", // HARDEN (T8.7)
];

function linkRow(id: string, section: SectionId, href: string): SettingDef {
  return {
    id,
    scope: "app",
    section,
    control: { kind: "link", href },
    titleKey: `shell.settings.${id}.title` as MessageKey,
    subtitleKey: `shell.settings.${id}.subtitle` as MessageKey,
    disabledIf: () => (AVAILABLE_ROUTES.includes(href.split("#")[0]!) ? null : SOON),
  };
}

function actionRow(
  id: string,
  section: SectionId,
  action: ActionId,
  extra: Partial<SettingDef> = {},
): SettingDef {
  return {
    id,
    scope: "app",
    section,
    control: { kind: "action", action },
    titleKey: `shell.settings.${id}.title` as MessageKey,
    subtitleKey: `shell.settings.${id}.subtitle` as MessageKey,
    disabledIf: () => SOON,
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------------------------

const AUTO_KO: readonly AutoKOMode[] = ["auto", "prompt", "off"];
const TURN_ORDER: readonly TurnOrder[] = ["clockwise", "counterclockwise"];

const BASE_ROWS: SettingDef[] = [
  // ---- A. Game (game scope, savable as preset default) ------------------------------------
  {
    id: "preset",
    scope: "game",
    section: "A",
    control: { kind: "preset" },
    structural: true,
    titleKey: "shell.settings.preset.title",
    subtitleKey: "shell.settings.preset.subtitle",
    subtitleVars: (ctx) => ({ game: ctx.preset.game }),
    get: (ctx) => ctx.draft.presetId,
    // The page swaps in the new preset's defaults (draftForPreset) — see SettingsPage.
  },
  {
    id: "players",
    scope: "game",
    section: "A",
    structural: true,
    control: {
      kind: "select",
      options: (ctx) =>
        playerChoices(ctx.preset).map((c) => {
          const locked = c.pro && !ctx.can("players7to8");
          return {
            value: c.value,
            label: locked ? t("shell.settings.pro", { value: c.value }) : String(c.value),
            locked,
            lockFeature: "players7to8",
          };
        }),
    },
    titleKey: "shell.settings.players.title",
    subtitleKey: "shell.settings.players.subtitle",
    visibleIf: (preset) => preset.maxPlayers > preset.minPlayers,
    get: (ctx) => ctx.draft.players,
    set: (ctx, v) => ({ kind: "game", draft: { ...ctx.draft, players: Number(v) } }),
  },
  {
    id: "layout",
    scope: "game",
    section: "A",
    control: {
      kind: "thumbnails",
      options: (ctx) =>
        layoutVariantsFor(ctx.draft.players).map((v) => ({
          value: v.id,
          label: t(v.labelKey as MessageKey),
          preview: { type: "layout", players: ctx.draft.players, id: v.id },
        })),
    },
    titleKey: "shell.settings.layout.title",
    subtitleKey: "shell.settings.layout.subtitle",
    // One arrangement (a two-player game with a single variant) is no choice.
    visibleIf: (_p, _g, ctx) => layoutVariantsFor(ctx.draft.players).length > 1,
    get: (ctx) => normalizeLayoutId(ctx.draft.players, ctx.draft.layoutId),
    set: (ctx, v) => ({ kind: "game", draft: { ...ctx.draft, layoutId: String(v) } }),
  },
  {
    id: "seats",
    scope: "game",
    section: "A",
    control: { kind: "subpage", page: "seats" },
    titleKey: "shell.settings.seats.title",
    subtitleKey: "shell.settings.seats.row",
    visibleIf: (_p, game) => game !== null,
  },
  {
    id: "startValue",
    scope: "game",
    section: "A",
    structural: true,
    control: { kind: "startValue" },
    titleKey: "shell.settings.start.title",
    titleVars: (ctx) => ({ counter: primaryCounter(ctx.preset).name }),
    subtitleKey: "shell.settings.start.subtitle",
    get: (ctx) => {
      const p = primaryCounter(ctx.preset);
      return ctx.draft.startOverrides[p.id] ?? defaultStart(ctx.preset, ctx.draft.players);
    },
    set: (ctx, v) => {
      const p = primaryCounter(ctx.preset);
      const start = defaultStart(ctx.preset, ctx.draft.players);
      const startOverrides = setOrOmit(ctx.draft.startOverrides, p.id, Number(v), start);
      return { kind: "game", draft: { ...ctx.draft, startOverrides } };
    },
  },
  {
    id: "counters",
    scope: "game",
    section: "A",
    structural: true,
    control: { kind: "subpage", page: "counters" },
    titleKey: "shell.settings.counters.title",
    subtitleKey: "shell.settings.counters.subtitle",
    visibleIf: (preset) => hasOptionalCounters(preset),
  },
  optionRow(
    "firstPlayerRule",
    "A",
    { kind: "select", options: opts(FIRST_PLAYER_RULES, "shell.firstPlayer") },
    {
      default: "random" satisfies FirstPlayerRule,
      titleKey: "shell.settings.firstPlayer.title",
      subtitleKey: "shell.settings.firstPlayer.subtitle",
      helpKey: "shell.settings.firstPlayer.help",
    },
  ),
  optionRow(
    "turnOrder",
    "A",
    { kind: "select", options: opts(TURN_ORDER, "shell.turnOrder") },
    { default: "clockwise", advanced: true },
  ),
  {
    id: "perSeatStart",
    scope: "game",
    section: "A",
    structural: true,
    advanced: true,
    control: { kind: "subpage", page: "perSeatStart" },
    titleKey: "shell.settings.perSeatStart.title",
    subtitleKey: "shell.settings.perSeatStart.subtitle",
    visibleIf: (preset, game) => hasPerSeatOverrides(preset) && game !== null,
  },
  {
    id: "thresholds",
    scope: "game",
    section: "A",
    structural: true,
    advanced: true,
    control: { kind: "subpage", page: "thresholds" },
    titleKey: "shell.settings.thresholds.title",
    subtitleKey: "shell.settings.thresholds.subtitle",
    visibleIf: (preset) => hasThresholds(preset),
  },
  {
    id: "saveDefaults",
    scope: "presetDefault",
    section: "A",
    advanced: true,
    control: { kind: "action", action: "saveDefaults" },
    titleKey: "shell.settings.saveDefaults.title",
    subtitleKey: "shell.settings.saveDefaults.subtitle",
    subtitleVars: (ctx) => ({ preset: ctx.preset.name }),
    // Without a game every change on this page already is the default.
    visibleIf: (_p, game) => game !== null,
  },
  {
    id: "restoreDefaults",
    scope: "presetDefault",
    section: "A",
    advanced: true,
    control: { kind: "action", action: "restoreDefaults" },
    titleKey: "shell.settings.restoreDefaults.title",
    subtitleKey: "shell.settings.restoreDefaults.subtitle",
    subtitleVars: (ctx) => ({ preset: ctx.preset.name }),
  },

  // ---- B. Gameplay (game scope; rows depend on the preset) --------------------------------
  optionRow(
    "autoKO",
    "B",
    { kind: "select", options: opts(AUTO_KO, "shell.autoKO") },
    {
      default: "auto",
      subtitleVars: (ctx) => ({ list: thresholdSourceList(ctx.preset) }),
      helpKey: "shell.settings.autoKO.help",
      visibleIf: (preset) => hasThresholds(preset),
    },
  ),
  optionRow(
    "commanderDamageLifeLoss",
    "B",
    { kind: "toggle" },
    { default: true, visibleIf: (preset) => hasOptionalLifeLink(preset) },
  ),
  // PROF-010/ART-008 (profiles lane): "Set seat backgrounds to commanders"; on unless turned off.
  {
    id: "commanderArt",
    scope: "game",
    section: "B",
    control: { kind: "toggle" },
    default: true,
    titleKey: "profiles.commanderArt.title",
    subtitleKey: "shell.settings.commanderArt.subtitle",
    helpKey: "profiles.commanderArt.help",
    visibleIf: (preset) =>
      preset.counters.some((c) => c.perCommander || c.scope === "playerVsOpponent"),
    get: (ctx) => ctx.draft.options.commanderArt !== false,
    set: (ctx, v) => withOption(ctx, "commanderArt", Boolean(v)),
  },
  optionRow(
    "turnTracking",
    "B",
    { kind: "toggle" },
    { default: false, helpKey: "shell.settings.turnTracking.help" },
  ),
  optionRow(
    "tapForCalculator",
    "B",
    { kind: "toggle" },
    { default: false, visibleIf: (preset) => preset.capabilities.includes("calculator") },
  ),
  optionRow(
    "firstTurnReminder",
    "B",
    { kind: "toggle" },
    {
      default: true,
      advanced: true,
      visibleIf: (preset) => preset.capabilities.includes("firstTurnReminder"),
    },
  ),
  optionRow(
    "partnersAllowed",
    "B",
    { kind: "toggle" },
    {
      default: true,
      advanced: true,
      visibleIf: (preset) => preset.capabilities.includes("partners"),
    },
  ),
  optionRow(
    "autoRevive",
    "B",
    { kind: "toggle" },
    { default: true, advanced: true, visibleIf: (preset) => hasThresholds(preset) },
  ),
  optionRow(
    "resetPerTurnFlags",
    "B",
    { kind: "toggle" },
    { default: true, advanced: true, visibleIf: (preset) => hasPerTurnCounters(preset) },
  ),
  optionRow("historyEnabled", "B", { kind: "toggle" }, { default: true, advanced: true }),

  // ---- C. Clock: src/features/timer/timerSettings.ts registers these rows ------------------

  // ---- D. Appearance (app) ----------------------------------------------------------------
  appRow(
    "theme",
    "D",
    { kind: "select", options: opts(["dark", "light", "highContrast"], "shell.theme") },
    { default: "dark" },
  ),
  appRow(
    "cardLayout",
    "D",
    {
      kind: "thumbnails",
      options: () =>
        (["default", "nameOnly", "bigFont"] as const).map((kind) => ({
          value: kind,
          label: t(`shell.cardLayout.${kind}`),
          preview: { type: "card", kind },
        })),
    },
    { default: "default" },
  ),
  // Includes the dice, coin and first-player animations (`diceAnimations`, once its own row).
  appRow(
    "reduceMotion",
    "D",
    {
      kind: "select",
      options: (ctx) => [
        ...opts(["system", "always", "never"], "shell.reduceMotion")(ctx),
        ...(diceOnly(ctx) ? [{ value: "dice", label: t("shell.reduceMotion.dice") }] : []),
      ],
    },
    {
      default: "system",
      get: (ctx) => (diceOnly(ctx) ? "dice" : ctx.app.reduceMotion),
      set: (_ctx, v) => ({
        kind: "app",
        patch:
          v === "dice"
            ? {}
            : { reduceMotion: v as AppSettings["reduceMotion"], diceAnimations: v !== "always" },
      }),
    },
  ),
  appRow(
    "onePlayerMode",
    "D",
    { kind: "toggle" },
    { default: false, helpKey: "shell.settings.onePlayerMode.help" },
  ),
  appRow(
    "badges",
    "D",
    { kind: "select", options: opts(["nonDefault", "always", "hidden"], "shell.badges") },
    { default: "nonDefault", advanced: true },
  ),
  appRow(
    "menuStyle",
    "D",
    { kind: "select", options: opts(["center", "strip"], "shell.menuStyle") },
    { default: "center", advanced: true, helpKey: "shell.settings.menuStyle.help" },
  ),
  // SET-031: the auto-hide option only applies to the toolbar strip.
  appRow(
    "autoHideMenu",
    "D",
    { kind: "toggle" },
    {
      default: false,
      advanced: true,
      visibleIf: (_p, _g, ctx) => ctx.app.menuStyle === "strip",
    },
  ),
  appRow(
    "cameraMode",
    "D",
    { kind: "select", options: opts(["off", "bottom", "top"], "shell.cameraMode") },
    { default: "off", advanced: true, helpKey: "shell.settings.cameraMode.help" },
  ),
  appRow("colorizeMiniGrids", "D", { kind: "toggle" }, { default: true, retired: true }),
  appRow(
    "bubbleMs",
    "D",
    {
      kind: "select",
      options: (ctx) =>
        [...new Set([1000, 2000, 3000, 5000, ctx.app.bubbleMs])].map((v) => ({
          value: v,
          label: t("shell.unit.seconds", { n: v / 1000 }),
        })),
    },
    { default: 2000, retired: true, set: (_c, v) => appPatch("bubbleMs", Number(v)) },
  ),

  // ---- E. Touch, sound and screen (app; the device rows are local only) --------------------
  appRow(
    "tapZones",
    "E",
    { kind: "select", options: opts(["halves", "buttons"], "shell.tapZones") },
    { default: "halves" },
  ),
  appRow("swipe", "E", { kind: "toggle" }, { default: false }),
  appRow("keepAwake", "E", { kind: "toggle" }, { default: true }),
  appRow(
    "haptics",
    "E",
    { kind: "toggle" },
    {
      default: true,
      advanced: (ctx) => !ctx.env.haptics,
      disabledIf: (ctx) => (ctx.env.haptics ? null : UNSUPPORTED),
    },
  ),
  {
    id: "sounds.alerts",
    scope: "app",
    section: "E",
    control: { kind: "toggle" },
    default: true,
    titleKey: "shell.settings.soundsAlerts.title",
    subtitleKey: "shell.settings.soundsAlerts.subtitle",
    get: (ctx) => ctx.app.sounds.alerts,
    set: (_c, v) => ({ kind: "app", patch: { sounds: { alerts: Boolean(v) } } }),
  },
  {
    id: "sounds.taps",
    scope: "app",
    section: "E",
    advanced: true,
    control: { kind: "toggle" },
    default: false,
    titleKey: "shell.settings.soundsTaps.title",
    subtitleKey: "shell.settings.soundsTaps.subtitle",
    get: (ctx) => ctx.app.sounds.taps,
    set: (_c, v) => ({ kind: "app", patch: { sounds: { taps: Boolean(v) } } }),
  },
  appRow(
    "hideSystemBars",
    "E",
    { kind: "toggle" },
    {
      default: false,
      advanced: (ctx) => !ctx.env.fullscreen,
      disabledIf: (ctx) =>
        ctx.env.fullscreen ? null : "shell.settings.badge.installForFullscreen",
    },
  ),
  // One choice for how soon a hold starts (`holdDelayMs`) and how fast it repeats (`holdRepeat`).
  {
    id: "holdSpeed",
    scope: "app",
    section: "E",
    advanced: true,
    control: {
      kind: "select",
      options: (ctx) => [
        ...opts(["slow", "normal", "fast"], "shell.holdRepeat")(ctx),
        ...(holdSpeed(ctx.app) === "custom"
          ? [{ value: "custom", label: t("shell.holdRepeat.custom") }]
          : []),
      ],
    },
    default: "normal",
    titleKey: "shell.settings.holdSpeed.title",
    subtitleKey: "shell.settings.holdSpeed.subtitle",
    get: (ctx) => holdSpeed(ctx.app),
    set: (_c, v) => ({
      kind: "app",
      patch: HOLD_SPEEDS[v as keyof typeof HOLD_SPEEDS] ?? {},
    }),
  },
  appRow(
    "confirmStyle",
    "E",
    { kind: "select", options: opts(["hold", "dialog"], "shell.confirmStyle") },
    { default: "hold", advanced: true },
  ),
  {
    id: "sounds.volume",
    scope: "app",
    section: "E",
    advanced: true,
    control: {
      kind: "select",
      options: (ctx) =>
        [...new Set([25, 50, 80, 100, volumeOf(ctx.app)])]
          .sort((a, b) => a - b)
          .map((v) => ({ value: v, label: t("shell.unit.percent", { n: v }) })),
    },
    default: 80,
    titleKey: "shell.settings.soundsVolume.title",
    subtitleKey: "shell.settings.soundsVolume.subtitle",
    visibleIf: (_p, _g, ctx) => ctx.app.sounds.alerts || ctx.app.sounds.taps,
    get: (ctx) => volumeOf(ctx.app),
    set: (_c, v) => ({ kind: "app", patch: { sounds: { volume: Number(v) / 100 } } }),
  },
  appRow(
    "keepAwakeFallback",
    "E",
    { kind: "toggle" },
    { default: false, advanced: true, visibleIf: (_p, _g, ctx) => ctx.app.keepAwake },
  ),

  // ---- G. Your data ------------------------------------------------------------------------
  {
    ...linkRow("signIn", "G", "/account"),
    subtitleVars: (ctx) => ({
      status: t(
        ctx.signedIn ? "shell.settings.signIn.signedIn" : "shell.settings.signIn.signedOut",
      ),
    }),
  },
  linkRow("exportData", "G", "/account#backup"),
  linkRow("myPresets", "G", "/builder"),
  linkRow("myImages", "G", "/images"),
  // A-11e: clears the scryfall-* SW caches + offline Scryfall copies (with a size readout).
  actionRow("clearImageCache", "G", "clearImageCache", { disabledIf: () => null, advanced: true }),
  // Opens the matching panel there (guests: an explanation that there is no account to delete).
  { ...linkRow("removeData", "G", "/account#remove-data"), advanced: true },
  { ...linkRow("deleteAccount", "G", "/account#delete-account"), advanced: true },

  // ---- H. Help and about -------------------------------------------------------------------
  {
    // Opens the install guide sheet (src/features/install/InstallGuide.tsx).
    id: "install",
    scope: "app",
    section: "H",
    control: { kind: "action", action: "install" },
    titleKey: "shell.settings.install.title",
    subtitleKey: "shell.settings.install.subtitle",
    visibleIf: (_p, _g, ctx) => !ctx.env.standalone,
  },
  linkRow("feedback", "H", "/feedback"),
  actionRow("share", "H", "share", { disabledIf: () => null }), // SET-040 (A-11e)
  linkRow("whatsNew", "H", "/whats-new"), // HARDEN (T8.7, SET-043)
  {
    ...linkRow("aboutCredits", "H", "/about"),
    subtitleVars: (ctx) => ({ version: ctx.version }),
  },
];

const registry: SettingDef[] = BASE_ROWS.map((r, i) => ({ order: i * 10, ...r }));

/** Add or replace rows (by id). Used by other lanes, e.g. TIMER-UI for section C. */
export function registerSettings(defs: readonly SettingDef[]): void {
  for (const def of defs) {
    const at = registry.findIndex((r) => r.id === def.id);
    const withOrder = { order: at >= 0 ? registry[at]!.order : registry.length * 10, ...def };
    if (at >= 0) registry[at] = withOrder;
    else registry.push(withOrder);
  }
}

/** Remove rows by id (e.g. the section-C placeholder once real timer rows exist). */
export function unregisterSettings(ids: readonly string[]): void {
  for (const id of ids) {
    const at = registry.findIndex((r) => r.id === id);
    if (at >= 0) registry.splice(at, 1);
  }
}

export function allSettings(): readonly SettingDef[] {
  return registry;
}

export function getSetting(id: string): SettingDef | undefined {
  return registry.find((r) => r.id === id);
}

export function isVisible(def: SettingDef, ctx: SettingsContext): boolean {
  if (def.visibleIf && !def.visibleIf(ctx.preset, ctx.game, ctx)) return false;
  return !def.retired || def.get?.(ctx) !== def.default;
}

export function isAdvanced(def: SettingDef, ctx: SettingsContext): boolean {
  return (
    def.retired === true ||
    (typeof def.advanced === "function" ? def.advanced(ctx) : def.advanced === true)
  );
}

/** Visible rows of a section, in order (SET-010). */
export function visibleSettings(section: SectionId, ctx: SettingsContext): SettingDef[] {
  return registry
    .filter((r) => r.section === section && isVisible(r, ctx))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Lower case without accents, so "clocks" typed on any keyboard finds "Clocks". */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** What the search looks at: section, title, subtitle and the choices ("dark" finds Theme). */
function searchText(def: SettingDef, ctx: SettingsContext): string {
  const c = def.control;
  /** Other words people look for ("vibrate", "sleep"); never shown. */
  const keywords = `shell.settings.${def.id}.keywords`;
  const choices =
    c.kind === "select" || c.kind === "thumbnails" ? c.options(ctx).map((o) => o.label) : [];
  return plain(
    [
      t(SECTION_TITLES[def.section]),
      settingTitle(def, ctx),
      settingSubtitle(def, ctx),
      ...(hasKey(keywords) ? [t(keywords)] : []),
      ...choices,
    ].join(" "),
  );
}

export interface SettingsSearch {
  /** Matching rows, advanced ones included, in page order. */
  rows: SettingDef[];
  /** A clock setting matches, but those rows only exist while a clock is on. */
  needsClock: boolean;
}

/** Rows whose text has every word of the query. An empty query finds nothing. */
export function searchSettings(query: string, ctx: SettingsContext): SettingsSearch {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return { rows: [], needsClock: false };
  const matches = (def: SettingDef) => {
    const text = searchText(def, ctx);
    return words.every((w) => text.includes(w));
  };
  const rows = SECTIONS.flatMap((s) => visibleSettings(s, ctx)).filter(matches);
  const needsClock =
    ctx.draft.timer.mode === "off" &&
    registry.some((r) => r.section === "C" && !r.retired && !isVisible(r, ctx) && matches(r));
  return { rows, needsClock };
}

export function settingTitle(def: SettingDef, ctx: SettingsContext): string {
  return t(def.titleKey, def.titleVars?.(ctx));
}

export function settingSubtitle(def: SettingDef, ctx: SettingsContext): string {
  return t(def.subtitleKey, def.subtitleVars?.(ctx));
}
