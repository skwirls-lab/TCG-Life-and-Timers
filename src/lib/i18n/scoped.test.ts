// @vitest-environment node
// @req SET-034 @req PERF-003
/** Scoped dictionaries: whoever uses their keys must load them, or the raw key would show. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCOPED = ["account", "art", "builder", "historyPast"];
const SRC = resolve(__dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [p] : [];
  });
}

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : resolve(dirname(from), spec);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}

/** Static imports only: a lazily loaded module runs too late (and must load its own copy). */
const imports = new Map<string, string[]>();
function importsOf(file: string): string[] {
  let list = imports.get(file);
  if (!list) {
    const code = readFileSync(file, "utf8");
    list = [...code.matchAll(/^(?:import|export)\s(?!type\b)[^;]*?["']([^"']+)["'];/gms)]
      .map((m) => resolveImport(file, m[1]!))
      .filter((p): p is string => p !== null && !p.endsWith(".json"));
    imports.set(file, list);
  }
  return list;
}

const isClient = (file: string) => /^"use client"/m.test(readFileSync(file, "utf8"));

function reaches(file: string, target: string): boolean {
  // A server page only holds references to client modules: their imports don't run for it.
  const server = file.includes("/src/app/") && !isClient(file);
  const seen = new Set<string>();
  const queue = [file];
  for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
    if (f === target) return true;
    if (seen.has(f)) continue;
    seen.add(f);
    if (server && f !== file && isClient(f)) continue;
    queue.push(...importsOf(f));
  }
  return false;
}

describe.each(SCOPED)("scoped dictionary %s", (name) => {
  const target = join(SRC, "lib/i18n", `${name}.ts`);
  const dictionary = JSON.parse(
    readFileSync(join(SRC, "i18n/en", `${name}.json`), "utf8"),
  ) as Record<string, string>;

  it("is loaded by every module that uses its keys", () => {
    const keys = new RegExp(`["'\`](${name}\\.[\\w.]*)`, "g");
    const missing = sources(SRC)
      .filter((f) => !f.includes("/i18n/"))
      .filter((f) => {
        const used = [...readFileSync(f, "utf8").matchAll(keys)].map((m) => m[1]!);
        // Whole keys of this dictionary, or the start of one built at run time.
        return used.some(
          (k) => k in dictionary || Object.keys(dictionary).some((d) => d.startsWith(k)),
        );
      })
      .filter((f) => !reaches(f, target));
    expect(missing).toEqual([]);
  });

  it("stays out of the board's first load", () => {
    expect(reaches(join(SRC, "features/board/PlayScreen.tsx"), target)).toBe(false);
    expect(reaches(join(SRC, "features/pwa/Providers.tsx"), target)).toBe(false);
  });
});
