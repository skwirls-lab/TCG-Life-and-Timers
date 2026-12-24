// @req AUTH-003 @req AUTH-004 @req AUTH-005 @req AUTH-006
/** "Remove my data", the sign-out panel's notes and the merge prompt: what the user is told. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowIds } from "@/lib/account/localOnly";
import type { MergePlan } from "@/lib/account/merge";
import { useAuth } from "@/lib/auth/store";
import { useCloud } from "@/lib/account/cloud";
import { MergePrompt } from "./MergePrompt";
import { RemoveData } from "./RemoveData";

const removeMyData = vi.fn(async (_keep: string) => {});
const resolveMerge = vi.fn();
let unsaved: RowIds = {};
vi.mock("@/lib/account/cloud", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  removeMyData: (keep: string) => removeMyData(keep),
  resolveMerge: (choice: string) => resolveMerge(choice),
  unsavedData: async () => unsaved,
}));
const download = vi.fn(async () => "export.json");
vi.mock("@/lib/account/export", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  downloadExport: () => download(),
}));

const google = {
  uid: "u1",
  email: "a@example.com",
  displayName: "A",
  photoURL: null,
  isAnonymous: false,
};

beforeEach(() => {
  removeMyData.mockClear();
  resolveMerge.mockClear();
  unsaved = {};
  useAuth.setState({ user: null });
  useCloud.setState({ mergePrompt: null, removal: "idle" });
});
afterEach(cleanup);

const confirm = () => screen.getByTestId<HTMLButtonElement>("account-remove-confirm");

describe("remove my data from this device", () => {
  it("tells a guest that nothing can be brought back, and offers the export", async () => {
    unsaved = { profiles: ["a", "b"], records: ["g"] };
    render(<RemoveData startOpen={false} />);
    fireEvent.click(screen.getByTestId("account-remove-data"));
    expect(confirm().disabled).toBe(true); // still counting
    const note = await screen.findByText(/2 profiles, 1 past game/);
    expect(note.parentElement!.textContent).toContain("can't be brought back");
    expect(screen.queryByTestId("account-unsaved-keep")).toBeNull();
    fireEvent.click(screen.getByTestId("account-export-first"));
    expect(await screen.findByText("Saved export.json")).toBeTruthy();
    fireEvent.click(confirm());
    expect(removeMyData).toHaveBeenCalledTimes(1);
    act(() => useCloud.setState({ removal: "working" }));
    expect(screen.getByRole("status").textContent).toBe("Removing your data…");
    act(() => useCloud.setState({ removal: "done" }));
    expect(screen.getByRole("status").textContent).toContain("was removed");
    cleanup();
    expect(useCloud.getState().removal).toBe("idle");
  });

  it("keeps what the account doesn't have, unless a signed-in user unticks it", async () => {
    useAuth.setState({ user: google });
    unsaved = { records: ["g1", "g2"] };
    render(<RemoveData startOpen />);
    expect((await screen.findByTestId("account-unsaved")).textContent).toContain("2 past games");
    fireEvent.click(confirm());
    expect(removeMyData).toHaveBeenLastCalledWith("unsaved");
    fireEvent.click(screen.getByTestId("account-remove-data"));
    fireEvent.click(await screen.findByTestId("account-unsaved-keep"));
    expect(screen.getByTestId("account-unsaved").textContent).toContain("gone for good");
    fireEvent.click(confirm());
    expect(removeMyData).toHaveBeenLastCalledWith("nothing");
  });

  it("asks nothing extra when everything is in the account", async () => {
    useAuth.setState({ user: google });
    render(<RemoveData startOpen />);
    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    expect(screen.queryByTestId("account-unsaved")).toBeNull();
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByTestId("account-remove-panel")).toBeNull();
  });
});

describe("merge prompt", () => {
  const plan = (over: Partial<MergePlan>): MergePlan => ({
    hasLocal: true,
    hasRemote: true,
    needsChoice: true,
    otherAccount: false,
    unsaved: {},
    here: { profiles: ["a"] },
    profileRenames: [],
    outcomes: [],
    counts: { local: 1, remote: 2 },
    ...over,
  });

  it("asks once more before deleting something no account has", () => {
    useCloud.setState({ mergePrompt: plan({ unsaved: { profiles: ["a"], decks: ["d"] } }) });
    render(<MergePrompt />);
    fireEvent.click(screen.getByTestId("account-merge-cloud"));
    expect(resolveMerge).not.toHaveBeenCalled();
    expect(screen.getByTestId("account-merge-lose").textContent).toContain("1 profile, 1 deck");
    fireEvent.click(screen.getByText("Back"));
    fireEvent.click(screen.getByTestId("account-merge-cloud"));
    fireEvent.click(screen.getByTestId("account-merge-lose-confirm"));
    expect(resolveMerge).toHaveBeenCalledWith("cloudOnly");
  });

  it("names the other account's data and offers a way out", () => {
    useCloud.setState({ mergePrompt: plan({ otherAccount: true, hasRemote: false }) });
    render(<MergePrompt />);
    expect(screen.getByRole("heading").textContent).toContain("another account");
    expect(screen.getByTestId("account-merge").textContent).toContain("1 profile on this device");
    expect(screen.getByTestId("account-merge-cancel")).toBeTruthy();
    fireEvent.click(screen.getByTestId("account-merge-cloud")); // all of it is in that account
    expect(resolveMerge).toHaveBeenCalledWith("cloudOnly");
    fireEvent.click(screen.getByTestId("account-merge-merge"));
    expect(resolveMerge).toHaveBeenLastCalledWith("merge");
  });
});
