// Presets (saved setups): Free = 1, Pro = unlimited, enforced only while the paywall is enabled.
// At the limit the save sheet offers to replace the preset, next to the upgrade.
// @req PAY-004
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TcgDb, setDbForTests } from "@/lib/db";
import { FREE_LIMITS, PRO_FEATURES } from "@/lib/entitlements/features";
import { rowForFeature, usePaywall } from "@/lib/entitlements/paywall";
import { useEntitlements } from "@/lib/entitlements/store";
import { createSetup, listSetups, type SetupDraft } from "@/lib/setups";
import { useGameStore } from "@/state/gameStore";
import { getBuiltInPreset } from "@/presets";
import { SaveSetupPrompt } from "./SaveSetupPrompt";
import { SaveSetupSheet } from "./SaveSetupSheet";

const draft: SetupDraft = {
  presetId: "mtg.commander",
  presetName: "MTG Commander",
  config: {},
  seats: [{ name: "Ann", color: "#f472b6", commanders: [] }],
  firstPlayerRule: "random",
};

let db: TcgDb;
beforeEach(() => {
  db = new TcgDb(`setups-limit-${Math.random()}`);
  setDbForTests(db);
});
afterEach(async () => {
  act(() => {
    usePaywall.getState().close();
    useEntitlements.getState().setPolicy("ALL_FREE");
    useEntitlements.getState().setPro(false);
    useGameStore.setState({ session: null });
  });
  setDbForTests(null);
  db.close();
  await db.delete();
});

const free = () => act(() => useEntitlements.getState().setPolicy("TIERED"));
const openSheet = (onClose = vi.fn()) => {
  render(<SaveSetupSheet open onClose={onClose} draft={draft} suggestion="Friday" />);
  return onClose;
};
const names = async () => (await listSetups(db)).map((s) => s.name);

describe("preset free limit", () => {
  it("is registered as a Pro feature with a free limit of 1 and a /pro row", () => {
    expect(PRO_FEATURES).toContain("savedSetupsUnlimited");
    expect(FREE_LIMITS.savedSetups).toBe(1);
    expect(rowForFeature("savedSetupsUnlimited")?.id).toBe("savedSetups");
  });

  it("free: the first preset just saves", async () => {
    free();
    openSheet();
    await waitFor(() => expect(screen.getByTestId("setup-save-new")).toBeEnabled());
    expect(screen.queryByTestId("setup-save-upgrade")).toBeNull();
    fireEvent.click(screen.getByTestId("setup-save-new"));
    await waitFor(async () => expect(await names()).toEqual(["Friday"]));
  });

  it("free: with one saved, replace it or upgrade; nothing is lost either way", async () => {
    free();
    const old = await createSetup("Old pod", { ...draft, presetId: "mtg.brawl" }, { db });
    const onClose = openSheet();
    fireEvent.click(await screen.findByTestId("setup-save-upgrade"));
    expect(usePaywall.getState()).toMatchObject({ isOpen: true, feature: "savedSetupsUnlimited" });
    expect(onClose).toHaveBeenCalled();
    expect(await names()).toEqual(["Old pod"]);

    expect(screen.queryByTestId("setup-save-new")).toBeNull();
    const replace = screen.getByTestId("setup-save-replace-0");
    expect(replace).toHaveTextContent("Replace “Old pod”");
    fireEvent.click(replace);
    await waitFor(async () => expect(await names()).toEqual(["Friday"]));
    expect((await listSetups(db))[0]).toMatchObject({ id: old.id, presetId: "mtg.commander" });
  });

  it("Pro and paywall-off: unlimited", async () => {
    await createSetup("One", draft, { db });
    openSheet();
    await waitFor(() => expect(screen.getByTestId("setup-save-new")).toBeEnabled());
    fireEvent.click(screen.getByTestId("setup-save-new"));
    await waitFor(async () => expect(await names()).toEqual(["One", "Friday"]));
    free();
    act(() => useEntitlements.getState().setPro(true));
    await waitFor(() => expect(screen.getByTestId("setup-save-new")).toBeEnabled());
  });
});

describe("“Save this setup as a preset” after a game", () => {
  it("saves the game just played, then says so; a game a preset already starts asks nothing", async () => {
    act(() => {
      useGameStore.getState().newGame({
        preset: getBuiltInPreset("mtg.commander")!,
        players: 2,
        seats: [{ name: "Ann" }, { name: "Ben" }],
      });
    });
    const first = render(<SaveSetupPrompt />);
    fireEvent.click(await screen.findByTestId("setup-prompt"));
    expect(await screen.findByTestId("setup-save-name")).toHaveValue("Ann, Ben · Commander");
    await waitFor(() => expect(screen.getByTestId("setup-save-new")).toBeEnabled());
    fireEvent.click(screen.getByTestId("setup-save-new"));
    expect(await screen.findByTestId("setup-prompt-saved")).toHaveTextContent(
      "Saved as “Ann, Ben · Commander”",
    );
    first.unmount();
    render(<SaveSetupPrompt />);
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.queryByTestId("setup-prompt")).toBeNull();
  });
});
