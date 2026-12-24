"use client";
/**
 * Labels for the Undo / Redo buttons (GAME-015): "Josh −3 life", "JP out", "Conner passed the turn".
 * Kept out of gameStore.ts: only menus that load on demand need it (PERF-003).
 */
import { useMemo } from "react";
import { redoStep, undoStep, type HistoryStep } from "@/engine";
import { t } from "@/lib/i18n";
import { useGameStore } from "./gameStore";

/** What undo / redo would change (null = nothing to undo / redo); word it with `stepLabel`. */
export function useUndoSteps(): { undo: HistoryStep | null; redo: HistoryStep | null } {
  const session = useGameStore((s) => s.session);
  return useMemo(
    () => ({
      undo: session ? undoStep(session) : null,
      redo: session ? redoStep(session) : null,
    }),
    [session],
  );
}

/** "Commander damage" → "commander damage"; names with more capitals ("Life Points", "XP") stay. */
const inSentence = (name: string) =>
  /^\p{Lu}[^\p{Lu}]*$/u.test(name) ? name[0]!.toLocaleLowerCase() + name.slice(1) : name;

const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

/** Use as "Undo: {label}" / "Redo: {label}" (see `useUndoSteps`). */
export function stepLabel(step: HistoryStep): string {
  const name = step.name ?? "";
  const counter = step.counterName ?? "";
  switch (step.kind) {
    case "counter": {
      const what = inSentence(counter);
      if (step.counterKind !== "number" || step.delta === undefined)
        return name ? t("engine.step.set", { name, counter: what }) : counter;
      const delta = signed(step.delta);
      return name
        ? t("engine.step.change", { name, delta, counter: what })
        : t("engine.step.changeShared", { delta, counter });
    }
    case "out":
      return t("engine.step.out", { name });
    case "back":
      return t("engine.step.back", { name });
    case "win":
      return t("engine.step.win", { name });
    case "draw":
      return t("engine.step.draw");
    case "turn":
      if (step.event?.kind === "turn") return t("engine.step.passed", { name });
      return t(step.event?.kind === "start" ? "engine.step.start" : "engine.step.first");
    case "token":
      return name
        ? t("engine.step.token", { name, counter })
        : t("engine.step.tokenCleared", { counter });
    case "reset":
      return t("engine.step.reset");
    case "seat":
      if (step.event?.kind === "seatAdd") return t("engine.step.joined", { name });
      if (step.event?.kind === "seatRemove") return t("engine.step.left", { name });
      return t("engine.step.seats");
    case "clock":
      return t("engine.step.clock");
    case "note":
      return t(step.event?.kind === "note" ? "engine.step.note" : "engine.step.roll");
    default:
      return t("engine.step.other");
  }
}
