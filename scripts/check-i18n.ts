/**
 * T0.6 / SET-034, two checks.
 *
 * 1. Every file that uses a key of a screen-scoped dictionary (src/lib/i18n/scoped/*) imports that
 *    module; without it the key's name would be shown instead of its text. `--fix` adds the imports.
 * 2. Flag hard-coded UI copy in feature components.
 * Looks for JSX text nodes and user-facing string attributes that contain letters.
 * Escape hatch: put `i18n-ignore` in a comment on the same line (with a reason).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/features", "src/app"];
const SKIP = [/\.test\.tsx?$/, /\/dev\//, /~offline/];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !SKIP.some((r) => r.test(p))) out.push(p);
  }
  return out;
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Scoped dictionary name → its keys. */
const scoped = new Map<string, string[]>();
for (const file of readdirSync("src/lib/i18n/scoped")) {
  const name = file.replace(/\.ts$/, "");
  const json = JSON.parse(readFileSync(`src/i18n/en/${name}.json`, "utf8")) as object;
  scoped.set(name, Object.keys(json));
}

/**
 * A string that starts like a key: "a.b.c", the fixed start of a template (`a.b.${x}`), or a group
 * whose keys are put together elsewhere ("a.b").
 */
const keyLiteral = /["'`]((?:[a-z][A-Za-z0-9]*\.)[A-Za-z0-9_.]*)(\$\{|["'`])/g;

function scopedNamesUsed(source: string): Set<string> {
  const used = new Set<string>();
  for (const [, text = "", end] of source.matchAll(keyLiteral)) {
    for (const [name, keys] of scoped) {
      if (used.has(name)) continue;
      const hit =
        end === "${"
          ? text.split(".").length > 2 && keys.some((k) => k.startsWith(text))
          : keys.some((k) => k === text || k.startsWith(`${text}.`));
      if (hit) used.add(name);
    }
  }
  return used;
}

const missing: string[] = [];
for (const f of sources("src")) {
  if (f.startsWith(join("src", "lib", "i18n"))) continue;
  const source = readFileSync(f, "utf8");
  const lacking = [...scopedNamesUsed(source)].filter(
    (n) => !source.includes(`"@/lib/i18n/scoped/${n}"`),
  );
  if (!lacking.length) continue;
  if (process.argv.includes("--fix")) {
    const add = lacking.map((n) => `import "@/lib/i18n/scoped/${n}";\n`).join("");
    const at = /^import .*from "@\/lib\/i18n";\n/m.exec(source) ?? /^import /m.exec(source);
    const pos = at ? at.index + (at[0].endsWith("\n") ? at[0].length : 0) : 0;
    writeFileSync(f, source.slice(0, pos) + add + source.slice(pos));
  } else for (const n of lacking) missing.push(`${f}: import "@/lib/i18n/scoped/${n}"`);
}
if (missing.length) {
  console.error(
    "Screen-scoped strings used without loading them (npm run lint:i18n-fix adds these):",
  );
  for (const m of missing) console.error("  " + m);
  process.exit(1);
}

const textNode = />\s*([A-Za-z][A-Za-z ,.'!?&-]{1,})\s*</g;
const attr = /\b(aria-label|title|placeholder|alt)="([^"]*[A-Za-z][^"]*)"/g;

const problems: string[] = [];
for (const root of ROOTS) {
  let files: string[] = [];
  try {
    files = walk(root);
  } catch {
    continue;
  }
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("i18n-ignore")) return;
      if (line.trim().startsWith("//") || line.trim().startsWith("*")) return;
      for (const m of line.matchAll(textNode))
        problems.push(`${f}:${i + 1}: text "${m[1]?.trim()}"`);
      for (const m of line.matchAll(attr)) problems.push(`${f}:${i + 1}: ${m[1]}="${m[2]}"`);
    });
  }
}

if (problems.length) {
  console.error(`Hard-coded UI strings found (${problems.length}). Use t("...") from @/lib/i18n:`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("i18n check: no hard-coded UI strings");
