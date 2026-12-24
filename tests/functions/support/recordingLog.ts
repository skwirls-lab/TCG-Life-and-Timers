import type { LogLike } from "../../../functions/src/logic/alerts";

export interface RecordingLog extends LogLike {
  lines: { level: "info" | "warn" | "error"; message: string; data?: Record<string, unknown> }[];
  /** The `alert` markers logged so far, in order. */
  markers(): unknown[];
}

export function recordingLog(): RecordingLog {
  const lines: RecordingLog["lines"] = [];
  const at = (level: "info" | "warn" | "error") => (message: string, data?: object) =>
    void lines.push({ level, message, ...(data ? { data: { ...data } } : {}) });
  return {
    lines,
    markers: () => lines.map((l) => l.data?.alert).filter((a) => a !== undefined),
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
  };
}
