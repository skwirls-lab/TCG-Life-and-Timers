// @req PWA-002 @req ARCH-001
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRECACHED_PAGES } from "./pages";

function routes(dir: string, base = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return routes(p, `${base}/${name}`);
    return name === "page.tsx" ? [base || "/"] : [];
  });
}

describe("pages stored for offline use", () => {
  it("lists every static page of the app", () => {
    const expected = routes("src/app").filter((r) => !r.startsWith("/dev/") && !r.includes("["));
    expect([...PRECACHED_PAGES].sort()).toEqual(expected.sort());
  });
});
