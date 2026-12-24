// @req PWA-004
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdatePrompt } from "./UpdatePrompt";
import { useActiveGameFlag } from "@/lib/app/activeGame";

type Listener = () => void;

/** A worker whose state changes can be played by the test. */
function fakeWorker(state = "installed") {
  const listeners: Listener[] = [];
  return {
    state,
    postMessage: vi.fn(),
    addEventListener: (_: string, cb: Listener) => listeners.push(cb),
    become(next: string) {
      this.state = next;
      listeners.forEach((cb) => cb());
    },
  };
}
type FakeWorker = ReturnType<typeof fakeWorker>;

function mockServiceWorker(
  waiting: FakeWorker | null,
  { active = {}, controller = {} }: { active?: object | null; controller?: object | null } = {},
) {
  const listeners: Record<string, Listener> = {};
  const reg = {
    waiting,
    active,
    installing: null as FakeWorker | null,
    addEventListener: (t: string, cb: Listener) => (listeners[t] = cb),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller,
      getRegistration: () => Promise.resolve(reg),
      addEventListener: (t: string, cb: Listener) => (listeners[t] = cb),
      removeEventListener: () => {},
    },
  });
  return { listeners, reg };
}

describe("UpdatePrompt", () => {
  afterEach(() => act(() => useActiveGameFlag.getState().setInProgress(false)));

  it("offers reload when a worker is waiting and no game is in progress", async () => {
    const waiting = fakeWorker();
    mockServiceWorker(waiting);
    render(<UpdatePrompt />);
    const btn = await screen.findByRole("button");
    act(() => btn.click());
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("offers an update found while the page is open", async () => {
    const { listeners, reg } = mockServiceWorker(null);
    render(<UpdatePrompt />);
    await waitFor(() => expect(listeners.updatefound).toBeDefined());
    const next = fakeWorker("installing");
    reg.installing = next;
    listeners.updatefound!();
    act(() => next.become("installed"));
    expect(screen.getByTestId("update-prompt")).toBeInTheDocument();
  });

  it("stays quiet during the first install, which also passes through the waiting state", async () => {
    const first = fakeWorker();
    const { listeners, reg } = mockServiceWorker(first, { active: null, controller: null });
    render(<UpdatePrompt />);
    await waitFor(() => expect(listeners.updatefound).toBeDefined());
    reg.installing = first;
    listeners.updatefound!();
    act(() => first.become("installed"));
    expect(screen.queryByTestId("update-prompt")).toBeNull();
  });

  it("goes away when the waiting worker was activated from another tab", async () => {
    const waiting = fakeWorker();
    mockServiceWorker(waiting);
    render(<UpdatePrompt />);
    await screen.findByTestId("update-prompt");
    act(() => waiting.become("activating"));
    expect(screen.queryByTestId("update-prompt")).toBeNull();
  });

  it("stays hidden while a game is in progress", async () => {
    const { listeners } = mockServiceWorker(fakeWorker());
    act(() => useActiveGameFlag.getState().setInProgress(true));
    render(<UpdatePrompt />);
    await waitFor(() => expect(listeners.updatefound).toBeDefined());
    expect(screen.queryByTestId("update-prompt")).toBeNull();
  });

  it("does not reload on controllerchange unless the user asked", async () => {
    const { listeners } = mockServiceWorker(null);
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
    render(<UpdatePrompt />);
    await waitFor(() => expect(listeners.controllerchange).toBeDefined());
    act(() => listeners.controllerchange!());
    expect(reload).not.toHaveBeenCalled();
  });
});
