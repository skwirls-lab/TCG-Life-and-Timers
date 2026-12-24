"use client";
/**
 * "End or reset" (GAME-010, LAY-011), shared by the toolbar strip and the center menu (MENU): a tap
 * opens the sheet that ends or resets the game; with the "hold" confirm style, holding it for a
 * second resets right away.
 */
import { useState, type ReactNode } from "react";
import { requestReset } from "@/features/history-past/whoWon";
import { afterOverlayClose } from "@/features/settings/afterOverlayClose";
import { useHold } from "@/lib/hooks/useHold";
import { useTap } from "@/lib/hooks/useTap";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/table";
import { cn } from "@/lib/ui/cn";
import { useDispatch, useGameStore } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { EndGameSheet } from "./lazySheets";

export const RESET_HOLD_MS = 1000;

interface Props {
  className: string;
  children: ReactNode;
  /** The game was reset or has ended, e.g. to close the menu (before the Who-won flow). */
  onDone?: () => void;
}

export function ResetButton({ className, children, onDone }: Props) {
  const holdMode = useSetting("confirmStyle") === "hold";
  const dispatch = useDispatch();
  const [dialog, setDialog] = useState(false);
  const [holding, setHolding] = useState(false);

  const doReset = () => {
    const game = useGameStore.getState().session?.game;
    if (!game) return;
    onDone?.();
    // HIST-031: the Who-won flow saves the game first (or the prompt is closed: no reset).
    // The "Game reset · Undo" snackbar is shown by GameFlowOverlays for every reset (D-039).
    void requestReset({ game, proceed: () => dispatch({ type: "RESET_GAME" }) });
  };

  const open = () => setDialog(true);
  const hold = useHold({
    delay: RESET_HOLD_MS,
    onPress: setHolding,
    onTap: open,
    onHold: doReset,
  });
  const tap = useTap<HTMLButtonElement>(open);

  const label = t(holdMode ? "board.toolbar.resetHold" : "board.toolbar.reset");
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        data-testid="toolbar-reset"
        className={cn(className, "overflow-hidden")}
        {...tap}
        {...(holdMode ? hold : {})}
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 bg-danger/40"
          style={{
            width: holding ? "100%" : "0%",
            transition: holding ? `width ${RESET_HOLD_MS}ms linear` : "none",
          }}
        />
        {children}
      </button>
      {dialog && (
        <EndGameSheet
          onClose={() => setDialog(false)}
          onEnded={() => {
            setDialog(false);
            onDone?.();
          }}
          onReset={() => {
            setDialog(false);
            // The Who-won prompt may open next: wait until this sheet has left history.
            afterOverlayClose(doReset);
          }}
        />
      )}
    </>
  );
}
