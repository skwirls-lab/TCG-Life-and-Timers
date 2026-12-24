// @req AUTH-004
import { describe, expect, it, vi } from "vitest";
import type { ChannelLike } from "@/lib/db/tabGuard";
import { browserAccountChannel, createPeers } from "./peers";

function channels() {
  const open = new Set<ChannelLike>();
  return (): ChannelLike => {
    const ch: ChannelLike = {
      onmessage: null,
      postMessage: (data) => {
        for (const other of open) if (other !== ch) setTimeout(() => other.onmessage?.({ data }));
      },
      close: () => void open.delete(ch),
    };
    open.add(ch);
    return ch;
  };
}
const quiet = { onStop: async () => {}, onChange: () => {} };
const times = { answerMs: 20, finishMs: 200 };

describe("account peers", () => {
  it("waits until every other tab has stopped", async () => {
    const channel = channels();
    const done: string[] = [];
    const tab = (name: string, ms: number) =>
      createPeers({
        channel,
        onChange: () => {},
        onStop: async () => {
          await new Promise((r) => setTimeout(r, ms));
          done.push(name);
        },
      });
    tab("fast", 0);
    tab("slow", 60);
    const me = createPeers({ channel, ...quiet });
    expect(await me.stopOthers(times)).toBe("stopped");
    expect(done).toEqual(["fast", "slow"]);
  });

  it("gives up on a tab that hangs, and doesn't wait for a failed one", async () => {
    const channel = channels();
    const me = createPeers({ channel, ...quiet });
    const failing = createPeers({
      channel,
      onChange: () => {},
      onStop: () => Promise.reject(new Error("x")),
    });
    expect(await me.stopOthers(times)).toBe("stopped");
    failing.close();
    createPeers({ channel, onChange: () => {}, onStop: () => new Promise(() => {}) });
    expect(await me.stopOthers(times)).toBe("timeout");
  });

  it("works alone, without a channel, and with a broken one", async () => {
    const alone = createPeers({ channel: channels(), ...quiet });
    expect(await alone.stopOthers(times)).toBe("stopped");
    const none = createPeers({ channel: () => null, ...quiet });
    expect(await none.stopOthers(times)).toBe("stopped");
    none.announceChange();
    none.close();
    const broken = createPeers({
      channel: () => {
        throw new Error("blocked");
      },
      ...quiet,
    });
    expect(await broken.stopOthers(times)).toBe("stopped");
  });

  it("announces changes, ignores foreign messages, and is silent once closed", async () => {
    const channel = channels();
    const onChange = vi.fn();
    const other = createPeers({ channel, onStop: async () => {}, onChange });
    const raw = channel();
    raw.postMessage("noise");
    raw.postMessage({ type: "stopped", from: "x", to: "nobody" });
    const me = createPeers({ channel, ...quiet });
    me.announceChange();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    other.close();
    me.announceChange();
    await new Promise((r) => setTimeout(r, 10));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("uses a BroadcastChannel in browsers", () => {
    const ch = browserAccountChannel();
    expect(ch).not.toBeNull();
    ch!.close();
    vi.stubGlobal("BroadcastChannel", undefined);
    expect(browserAccountChannel()).toBeNull();
    vi.unstubAllGlobals();
  });
});
