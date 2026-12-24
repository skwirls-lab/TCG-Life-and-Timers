// Steps inside a page and the "leave without saving?" guard, on jsdom's real (async) history.
// @req SEAT-005
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageShell } from "@/components/ui";
import { overlayStack, resetOverlayStackForTests } from "@/lib/hooks/overlayStack";
import { stepBack, useBackLevels } from "./backLevels";
import { useLeaveGuard } from "./leaveGuard";

const router = { back: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/profiles",
  useSearchParams: () => new URLSearchParams(),
}));

const pressBack = async () => {
  await act(async () => {
    const popped = new Promise((r) => window.addEventListener("popstate", r, { once: true }));
    window.history.back();
    await popped;
    await new Promise((r) => setTimeout(r, 20));
  });
};
const settled = () => act(() => new Promise((r) => setTimeout(r, 20)));
const arrow = () => fireEvent.click(screen.getByTestId("page-back"));
/** How far history is above the page's own entry. */
const depth = () => overlayStack().snapshot().length;

beforeEach(() => {
  window.history.pushState({ page: true }, "", "/profiles");
  resetOverlayStackForTests();
  router.back.mockClear();
  router.push.mockClear();
  router.replace.mockClear();
});
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
});

function Steps({ start = 0 }: { start?: number }) {
  const [step, setStep] = useState(start);
  useBackLevels("steps", step, () => setStep((s) => s - 1));
  return (
    <PageShell title="Steps">
      <output data-testid="step">{step}</output>
      <button onClick={() => setStep((s) => s + 1)}>Next</button>
    </PageShell>
  );
}

const step = () => screen.getByTestId("step").textContent;

describe("useBackLevels", () => {
  it("Back and the arrow each go one step back, then the arrow leaves the page", async () => {
    render(<Steps />);
    fireEvent.click(screen.getByText("Next"));
    fireEvent.click(screen.getByText("Next"));
    expect(step()).toBe("2");
    expect(depth()).toBe(2);
    await pressBack();
    expect(step()).toBe("1");
    expect(depth()).toBe(1);
    arrow();
    expect(step()).toBe("0");
    await settled();
    expect(depth()).toBe(0);
    expect(window.history.state).toEqual({ page: true });
    expect(router.replace).not.toHaveBeenCalled();
    arrow();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  });

  it("holds an entry for every step it opens on, and gives them all back when it goes", async () => {
    const { unmount } = render(<Steps start={3} />);
    expect(depth()).toBe(3);
    unmount();
    await settled();
    expect(depth()).toBe(0);
    expect(window.history.state).toEqual({ page: true });
    expect(stepBack()).toBe(false);
  });

  it("takes its entries over after a reload; a page that starts over steps over them", async () => {
    const first = render(<Steps start={2} />);
    first.unmount();
    // The reload: same history entry, nothing in memory.
    window.history.pushState({ overlay: "steps.2", overlays: ["steps.1", "steps.2"] }, "");
    resetOverlayStackForTests();
    const again = render(<Steps start={2} />);
    act(() => overlayStack().settle());
    const length = window.history.length;
    expect(depth()).toBe(2);
    fireEvent.click(screen.getByText("Next"));
    expect(window.history.length).toBe(length + 1);
    await pressBack();
    expect(step()).toBe("2");
    again.unmount();
    await settled();

    window.history.pushState({ overlay: "steps.1", overlays: ["steps.1"] }, "");
    resetOverlayStackForTests();
    render(<Steps />);
    act(() => overlayStack().settle());
    await settled();
    expect(depth()).toBe(0);
    expect(step()).toBe("0");
  });

  it("a step that refuses to close keeps its entry", async () => {
    function Stubborn() {
      useBackLevels("stubborn", 1, asked);
      return null;
    }
    const asked = vi.fn();
    render(<Stubborn />);
    await pressBack();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(depth()).toBe(1);
    await pressBack();
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

const stored = vi.fn(async () => true);

/** A list with an editor on top: the profiles screen in miniature. */
function Editor({ withSave = false }: { withSave?: boolean }) {
  const [open, setOpen] = useState(false);
  useBackLevels("editor", open ? 1 : 0, () => setOpen(false));
  return (
    <PageShell title="Editor">
      {open ? <Form withSave={withSave} /> : <button onClick={() => setOpen(true)}>Open</button>}
    </PageShell>
  );
}
function Form({ withSave }: { withSave: boolean }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  useLeaveGuard(text !== saved, {
    ...(withSave
      ? {
          onSave: async () => {
            const ok = await stored();
            if (ok) setSaved(text);
            return ok;
          },
        }
      : {}),
  });
  return <input aria-label="Name" value={text} onChange={(e) => setText(e.target.value)} />;
}
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText("Name"), { target: { value } });
const question = () => screen.queryByTestId("leave-guard");

describe("useLeaveGuard", () => {
  beforeEach(() => stored.mockClear());

  it("nothing changed: Back just goes back", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByText("Open"));
    await pressBack();
    expect(question()).toBeNull();
    expect(screen.getByText("Open")).toBeVisible();
  });

  it("phone Back asks; Keep editing keeps the text and asks again next time", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByText("Open"));
    type("Dana");
    for (let i = 0; i < 2; i++) {
      await pressBack();
      expect(question()).toBeVisible();
      fireEvent.click(screen.getByTestId("leave-guard-stay"));
      await settled();
      expect(question()).toBeNull();
      expect(screen.getByLabelText("Name")).toHaveValue("Dana");
    }
    // Back on the question itself means "stay" too.
    arrow();
    expect(question()).toBeVisible();
    await pressBack();
    expect(question()).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("Dana");
  });

  it("Leave without saving goes the one step that was asked for", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByText("Open"));
    type("Dana");
    await pressBack();
    fireEvent.click(screen.getByTestId("leave-guard-leave"));
    await settled();
    expect(screen.getByText("Open")).toBeVisible();
    expect(depth()).toBe(0);
    expect(window.history.state).toEqual({ page: true });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("the brand mark asks as well, and Leave then goes Home from the page's own entry", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByText("Open"));
    type("Dana");
    fireEvent.click(screen.getByTestId("page-home"));
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("leave-guard-leave"));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/"));
    expect(window.history.state).toEqual({ page: true });
  });

  it("offers Save; a save that fails keeps the editor open", async () => {
    stored.mockResolvedValueOnce(false);
    render(<Editor withSave />);
    fireEvent.click(screen.getByText("Open"));
    type("Dana");
    arrow();
    fireEvent.click(screen.getByTestId("leave-guard-save"));
    await settled();
    expect(question()).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("Dana");
    arrow();
    fireEvent.click(screen.getByTestId("leave-guard-save"));
    await settled();
    expect(stored).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Open")).toBeVisible();
    expect(depth()).toBe(0);
  });

  it("undoing the change drops the guard", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByText("Open"));
    type("D");
    expect(depth()).toBe(2);
    type("");
    await settled();
    expect(depth()).toBe(1);
    arrow();
    expect(question()).toBeNull();
    expect(screen.getByText("Open")).toBeVisible();
  });
});
