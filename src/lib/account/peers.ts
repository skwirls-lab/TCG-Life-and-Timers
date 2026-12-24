/**
 * Coordination between open tabs of the app when the account's data on this device changes hands
 * (sign-out, "Remove my data"). The tab that signs out asks the others to stop syncing and waits
 * for their answer, so no tab is left comparing the cloud with tables that are being emptied.
 *
 * Without BroadcastChannel, or when a tab is frozen and can't answer, the sync engine protects
 * itself: it stops when the saved sync state is gone (see src/lib/sync/engine.ts).
 */
import type { ChannelLike } from "@/lib/db/tabGuard";

export const ACCOUNT_CHANNEL = "tcg-life-account";

type Message =
  /** Stop syncing now. */
  | { type: "stop"; from: string }
  /** Answers to "stop": received / done. */
  | { type: "stopping" | "stopped"; from: string; to: string }
  /** The local data was replaced: reload what is kept in memory. */
  | { type: "changed"; from: string };

export interface PeerTimes {
  /** How long to wait for tabs to report that they are there (ms). */
  answerMs: number;
  /** How long to wait for those tabs to finish (ms). */
  finishMs: number;
}

export interface Peers {
  /** Ask every other tab to stop syncing. Resolves when they did, or after the timeout. */
  stopOthers(times?: Partial<PeerTimes>): Promise<"stopped" | "timeout">;
  announceChange(): void;
  close(): void;
}

const isMessage = (x: unknown): x is Message =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as Message).type === "string" &&
  typeof (x as Message).from === "string";

export function browserAccountChannel(): ChannelLike | null {
  if (typeof BroadcastChannel === "undefined") return null;
  return new BroadcastChannel(ACCOUNT_CHANNEL) as unknown as ChannelLike;
}

export function createPeers(opts: {
  channel: () => ChannelLike | null;
  onStop: () => Promise<void>;
  onChange: () => void;
  id?: string;
}): Peers {
  const id = opts.id ?? Math.random().toString(36).slice(2);
  let ch: ChannelLike | null = null;
  try {
    ch = opts.channel();
  } catch {
    ch = null;
  }
  const post = (m: Message) => {
    try {
      ch?.postMessage(m);
    } catch {
      // A closed channel: nobody to tell.
    }
  };
  /** Tabs that answered the current request → whether they are done. */
  let answers: Map<string, boolean> | null = null;
  let onAnswer: () => void = () => {};
  if (ch)
    ch.onmessage = ({ data }) => {
      if (!isMessage(data) || data.from === id) return;
      if (data.type === "stop") {
        post({ type: "stopping", from: id, to: data.from });
        void opts
          .onStop()
          .catch(() => {})
          .then(() => post({ type: "stopped", from: id, to: data.from }));
      } else if (data.type === "changed") opts.onChange();
      else if (data.to === id && answers) {
        answers.set(data.from, data.type === "stopped" || answers.get(data.from) === true);
        onAnswer();
      }
    };
  return {
    async stopOthers({ answerMs = 300, finishMs = 4000 } = {}) {
      if (!ch) return "stopped";
      const mine = new Map<string, boolean>();
      answers = mine;
      post({ type: "stop", from: id });
      await new Promise((r) => setTimeout(r, answerMs));
      const done = () => [...mine.values()].every(Boolean);
      const result = await new Promise<"stopped" | "timeout">((resolve) => {
        if (done()) return resolve("stopped");
        const timer = setTimeout(() => resolve("timeout"), finishMs);
        onAnswer = () => {
          if (!done()) return;
          clearTimeout(timer);
          resolve("stopped");
        };
      });
      onAnswer = () => {};
      answers = null;
      return result;
    },
    announceChange: () => post({ type: "changed", from: id }),
    close() {
      if (!ch) return;
      ch.onmessage = null;
      ch.close();
      ch = null;
    },
  };
}
