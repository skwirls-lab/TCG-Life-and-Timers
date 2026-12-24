// @req PWA-004
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UPDATE_CHECK_MS, UpdatePrompt } from "./UpdatePrompt";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

function mockServiceWorker(
  waiting: { postMessage: ReturnType<typeof vi.fn> } | null,
  update = vi.fn(() => Promise.resolve()),
) {
  const listeners: Record<string, () => void> = {};
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller: {},
      getRegistration: () => Promise.resolve({ waiting, update, addEventListener: () => {} }),
      addEventListener: (t: string, cb: () => void) => (listeners[t] = cb),
      removeEventListener: () => {},
    },
  });
  return listeners;
}

describe("UpdatePrompt", () => {
  afterEach(() => {
    pathname = "/";
    vi.useRealTimers();
  });

  it("offers reload when a worker is waiting", async () => {
    const waiting = { postMessage: vi.fn() };
    mockServiceWorker(waiting);
    render(<UpdatePrompt />);
    const btn = await screen.findByRole("button");
    act(() => btn.click());
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("stays hidden on the board", async () => {
    mockServiceWorker({ postMessage: vi.fn() });
    pathname = "/play";
    render(<UpdatePrompt />);
    await waitFor(() => expect(screen.queryByTestId("update-prompt")).toBeNull());
  });

  it("looks for a new version when the app comes back after an hour, not sooner", async () => {
    const update = vi.fn(() => Promise.resolve());
    mockServiceWorker(null, update);
    const start = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(start);
    render(<UpdatePrompt />);
    await act(async () => {});
    now.mockReturnValue(start + UPDATE_CHECK_MS - 1);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).not.toHaveBeenCalled();
    now.mockReturnValue(start + UPDATE_CHECK_MS);
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it("does not reload on controllerchange unless the user asked", async () => {
    const listeners = mockServiceWorker(null);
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
