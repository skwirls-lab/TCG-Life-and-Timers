/**
 * Minimal typed i18n (SET-034). Each feature lane owns one JSON file in src/i18n/en/
 * with keys prefixed by its namespace (e.g. "board.*"). Register new files below.
 *
 * Scoped dictionaries: typed here like the others, but only shipped with the features that use
 * them, so they don't weigh on every route (PERF-003; /play's first load is at its size cap):
 *   src/i18n/en/account.json     → import "@/lib/i18n/account"
 *   src/i18n/en/art.json         → import "@/lib/i18n/art"
 *   src/i18n/en/builder.json     → import "@/lib/i18n/builder"
 *   src/i18n/en/historyPast.json → import "@/lib/i18n/historyPast"
 * scoped.test.ts checks that every module using their keys (also) loads them.
 * Route-scoped dictionaries with their own function:
 *   src/i18n/en/pro.json → `tPro` from ./pro.ts (the Pro entry points; keys "pro.*")
 */
import common from "@/i18n/en/common.json";
import engine from "@/i18n/en/engine.json";
import type account from "@/i18n/en/account.json";
import type art from "@/i18n/en/art.json";
import board from "@/i18n/en/board.json";
import brand from "@/i18n/en/brand.json";
import type builder from "@/i18n/en/builder.json";
import history from "@/i18n/en/history.json";
import type historyPast from "@/i18n/en/historyPast.json";
import install from "@/i18n/en/install.json";
import legal from "@/i18n/en/legal.json";
import pay from "@/i18n/en/pay.json";
import presets from "@/i18n/en/presets.json";
import profiles from "@/i18n/en/profiles.json";
import seat from "@/i18n/en/seat.json";
import setups from "@/i18n/en/setups.json";
import shell from "@/i18n/en/shell.json";
import timer from "@/i18n/en/timer.json";
import tools from "@/i18n/en/tools.json";
import whoWon from "@/i18n/en/whoWon.json";

const dictionaries = [
  common,
  engine,
  board,
  brand,
  history,
  install,
  legal,
  pay,
  presets,
  profiles,
  seat,
  setups,
  shell,
  timer,
  tools,
  whoWon,
] as const;

type Merge<T extends readonly object[]> = T extends readonly [infer H, ...infer R extends object[]]
  ? H & Merge<R>
  : unknown;

/** Loaded by their own modules (see above). */
type Scoped = typeof account & typeof art & typeof builder & typeof historyPast;

export type Messages = Merge<typeof dictionaries> & Scoped;
export type MessageKey = keyof Messages & string;

const messages: Record<string, string> = Object.assign({}, ...dictionaries);

/** Add a scoped dictionary (called once by its module, before anything renders). */
export function addMessages(dictionary: Record<string, string>): void {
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
