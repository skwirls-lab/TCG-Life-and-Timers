/**
 * Route-scoped copy for the install guide (the launcher's "Install TCGTempo" entry and Settings →
 * Install app). Not merged into the global dictionaries in ./index.ts, which ship with every route
 * including /play (at its size cap, PERF-003): only the install guide's modules carry it.
 */
import installGuide from "@/i18n/en/installGuide.json";

export type InstallGuideKey = keyof typeof installGuide & string;

const messages: Record<string, string> = installGuide;

/** Translate an `installGuide.*` key. */
export function tInstall(key: InstallGuideKey): string {
  return messages[key] ?? key;
}
