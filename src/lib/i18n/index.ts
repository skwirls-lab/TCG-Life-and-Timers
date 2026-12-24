/**
 * Minimal typed i18n (SET-034). Each feature lane owns one JSON file in src/i18n/en/
 * with keys prefixed by its namespace (e.g. "board.*"). Register new files below.
 *
 * Screen-scoped dictionaries don't ship with every route (the board's first load has a hard size
 * budget, PERF-003). Their keys are part of `MessageKey`, but their text is only there once a
 * module has imported `@/lib/i18n/scoped/<name>`: every file that uses such a key must import it,
 * which `npm run lint` (scripts/check-i18n.ts) enforces.
 *   src/i18n/en/pro.json → `tPro` from ./pro.ts; installGuide.json → `tInstall` from
 *   ./installGuide.ts; accountData.json → `tData` from ./accountData.ts (the older pattern, same
 *   purpose).
 */
import common from "@/i18n/en/common.json";
import engine from "@/i18n/en/engine.json";
import type art from "@/i18n/en/art.json";
import board from "@/i18n/en/board.json";
import brand from "@/i18n/en/brand.json";
import type install from "@/i18n/en/install.json";
import legal from "@/i18n/en/legal.json";
import type presets from "@/i18n/en/presets.json";
import type seat from "@/i18n/en/seat.json";
import type gameFlow from "@/i18n/en/gameFlow.json";
import type setups from "@/i18n/en/setups.json";
import shell from "@/i18n/en/shell.json";
import timer from "@/i18n/en/timer.json";
import type account from "@/i18n/en/account.json";
import type artPages from "@/i18n/en/artPages.json";
import type builder from "@/i18n/en/builder.json";
import type gameOver from "@/i18n/en/gameOver.json";
import type history from "@/i18n/en/history.json";
import type historyPast from "@/i18n/en/historyPast.json";
import type pay from "@/i18n/en/pay.json";
import type profiles from "@/i18n/en/profiles.json";
import type settings from "@/i18n/en/settings.json";
import type setup from "@/i18n/en/setup.json";
import type table from "@/i18n/en/table.json";
import type share from "@/i18n/en/share.json";
import type timerSettings from "@/i18n/en/timerSettings.json";
import type tools from "@/i18n/en/tools.json";

const dictionaries = [common, engine, board, brand, legal, shell, timer] as const;

type Merge<T extends readonly object[]> = T extends readonly [infer H, ...infer R extends object[]]
  ? H & Merge<R>
  : unknown;

/** Screen-scoped dictionaries: typed here, loaded by `@/lib/i18n/scoped/<name>` (see above). */
type ScopedDictionaries = [
  typeof setups,
  typeof presets,
  typeof install,
  typeof art,
  typeof account,
  typeof artPages,
  typeof builder,
  typeof gameFlow,
  typeof gameOver,
  typeof history,
  typeof historyPast,
  typeof pay,
  typeof profiles,
  typeof seat,
  typeof settings,
  typeof setup,
  typeof table,
  typeof share,
  typeof timerSettings,
  typeof tools,
];

export type Messages = Merge<typeof dictionaries> & Merge<ScopedDictionaries>;
export type MessageKey = keyof Messages & string;

const messages: Record<string, string> = Object.assign({}, ...dictionaries);

/** Adds a screen-scoped dictionary. Called once by each module in ./scoped. */
export function registerMessages(dictionary: Record<string, string>): void {
  Object.assign(messages, dictionary);
}

/** Translate a key, replacing {name} placeholders. Unknown keys return the key (and warn in dev). */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s = messages[key];
  if (s === undefined) {
    if (process.env.NODE_ENV !== "production") console.warn(`[i18n] missing key ${key}`);
    return key;
  }
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

/** Pluralization helper: picks `${key}.one` or `${key}.other`. */
export function tp(base: string, count: number, vars?: Record<string, string | number>): string {
  const key = (count === 1 ? `${base}.one` : `${base}.other`) as MessageKey;
  return t(key, { count, ...vars });
}

export function hasKey(key: string): key is MessageKey {
  return key in messages;
}
