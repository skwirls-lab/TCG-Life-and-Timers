// The half-filled setup survives a reload, never a fresh "New game".
// @req GAME-001
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getBuiltInPreset } from "@/presets";
import { stateForPreset, updateSeat } from "./setupModel";

const preset = getBuiltInPreset("mtg.commander")!;
const state = updateSeat(stateForPreset(preset, undefined), 1, { name: "Ben" });
const draft = { path: [0, 2], state, preset, source: null };

/** A fresh copy of the module is a fresh document; `type` is how it was loaded. */
async function load(type: "navigate" | "reload" | "back_forward", path = "/setup") {
  vi.resetModules();
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    { type, name: `http://localhost:3000${path}` } as unknown as PerformanceEntry,
  ]);
  return import("./setupDraft");
}

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/setup");
});

describe("setup draft", () => {
  it("comes back after a reload, once", async () => {
    (await load("navigate")).saveSetupDraft(draft);
    const m = await load("reload");
    expect(m.readSetupDraft()).toMatchObject({ path: [0, 2], preset: { id: "mtg.commander" } });
    expect(m.readSetupDraft()!.state).toEqual(state);
    m.leaveSetupDraft();
    expect(m.readSetupDraft()).toBeNull();
  });

  it("a new game starts clean; Back onto one of the steps continues", async () => {
    const m = await load("navigate", "/");
    m.saveSetupDraft(draft);
    expect(m.readSetupDraft()).toBeNull();
    window.history.replaceState({ overlay: "setup.1", overlays: ["setup.1"] }, "");
    expect(m.readSetupDraft()?.path).toEqual([0, 2]);
    // Somebody else's sheet isn't a step of ours.
    window.history.replaceState({ overlay: "abc-1", overlays: ["abc-1"] }, "");
    expect(m.readSetupDraft()).toBeNull();
  });

  it("belongs to its own address, and ends when the game starts", async () => {
    const m = await load("reload");
    m.saveSetupDraft(draft);
    window.history.replaceState(null, "", "/setup?setup=pod");
    expect(m.readSetupDraft()).toBeNull();
    window.history.replaceState(null, "", "/setup");
    expect(m.readSetupDraft()).not.toBeNull();
    m.clearSetupDraft();
    expect(m.readSetupDraft()).toBeNull();
    sessionStorage.setItem("tcg.setup.draft.v1", "{oops");
    expect(m.readSetupDraft()).toBeNull();
  });
});
