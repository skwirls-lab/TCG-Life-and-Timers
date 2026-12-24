/**
 * Route-scoped copy about the user's data (Account → Your data, the sign-out panel, the merge
 * prompt). Kept out of the global dictionaries in ./index.ts so it doesn't ship with /play
 * (PERF-003), like ./pro.ts.
 */
import accountData from "@/i18n/en/accountData.json";

export type AccountDataKey = keyof typeof accountData & string;

const messages: Record<string, string> = accountData;

/** Translate an `accountData.*` key, replacing {name} placeholders (same rules as `t`). */
export function tData(key: AccountDataKey, vars?: Record<string, string | number>): string {
  let s = messages[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

const ROW_ORDER = ["profiles", "decks", "setups", "presets", "records", "art"] as const;

/** "3 profiles, 1 deck, 12 past games" for row ids per table; "" when there are none. */
export function describeRows(
  rows: Partial<Record<(typeof ROW_ORDER)[number], readonly string[]>>,
): string {
  return ROW_ORDER.flatMap((table) => {
    const count = rows[table]?.length ?? 0;
    if (!count) return [];
    return [tData(`accountData.rows.${table}.${count === 1 ? "one" : "other"}`, { count })];
  }).join(", ");
}
