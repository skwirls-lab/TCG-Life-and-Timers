// @req PROF-010 @req CUS-001
import { describe, expect, it } from "vitest";
import { copyPreset } from "@/lib/customPresets";
import { getBuiltInPreset } from "@/presets";
import { samePlay, usesCommanders } from "./family";

const commander = getBuiltInPreset("mtg.commander")!;
const brawl = getBuiltInPreset("mtg.brawl")!;
const constructed = getBuiltInPreset("mtg.constructed")!;

describe("game types that play the same game", () => {
  it("a house-rules copy goes with its original, whatever it is called", () => {
    const copy = { ...copyPreset(commander), name: "Friday rules", game: "Our table" };
    expect(copy.id).not.toBe(commander.id);
    expect(samePlay(copy, commander)).toBe(true);
    expect(samePlay(commander, copy)).toBe(true);
    expect(samePlay(copyPreset(copy), copy)).toBe(true);
  });

  it("formats stay apart", () => {
    expect(samePlay(commander, brawl)).toBe(false);
    expect(samePlay(copyPreset(commander), constructed)).toBe(false);
    expect(usesCommanders(commander)).toBe(true);
    expect(usesCommanders(constructed)).toBe(false);
  });
});
