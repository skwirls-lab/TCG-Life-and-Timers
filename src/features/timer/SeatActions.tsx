"use client";
/**
 * The action bar along the player's edge of a seat tile (T2.3 / T2.4 / T2.6):
 *
 * - PASS TURN on the turn holder: by far the biggest button (TMR-003/004)
 * - ⚡ Respond on every other living seat (TMR-005), ↩ Pass back on the responder (TMR-006), and
 *   ↩ Return on the turn holder while others respond (TMR-008/009)
 * - Attack / Blockers declared when that window is on (lazy, Blockers.tsx)
 * - for 3 s after passing, Undo on the seat that passed (TMR-004)
 *
 * Buttons are pointer-based, so they work while others touch the screen (INP-001).
 */
import { Hand, Undo2, Zap } from "lucide-react";
import { digitScale } from "@/features/board/digitScale";
import { useRef, useState } from "react";
import { useSnackbar, type SnackAnchor } from "@/components/ui/Snackbar";
import { TapButton } from "@/components/ui/TapButton";
import type { SeatId } from "@/engine";
import { useHold } from "@/lib/hooks/useHold";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import type { Rotation } from "@/lib/ui/rotation";
import { useGameStore } from "@/state/gameStore";
import { passTurn, playTone } from "./actions";
import { useBlockersUi } from "./blockersUi";
import type { SeatTimerView } from "./model";
import { useTimerUi } from "./timerUi";

export const PASS_HOLD_MS = 600;
export const PASS_UNDO_MS = 3000;
/** A second tap this soon after PASS was meant for PASS, not for what took its place. */
const BOUNCE_MS = 350;

export type SeatButton =
  "pass" | "return" | "passback" | "declared" | "respond" | "attack" | "undo";

/** The buttons a seat has right now, main one first. */
export function seatButtons(view: SeatTimerView | undefined, undo: boolean): SeatButton[] {
  if (!view?.show) return [];
  const out: SeatButton[] = [];
  if (view.canPass) out.push("pass");
  if (view.canReturn) out.push("return");
  if (view.canPassBack) out.push("passback");
  if (view.canDeclare) out.push("declared");
  if (view.canRespond) out.push("respond");
  if (view.canAttack) out.push("attack");
  if (undo && out.length < 2) out.push("undo");
  return out;
}

const isSide = (b: SeatButton) => b === "attack" || b === "undo";
/** PASS and Attack do opposite things: keep them clearly apart. */
const gapFor = (buttons: readonly SeatButton[]) => (buttons.some(isSide) ? 10 : 6);

/** Width the bar needs (tileLayout.ts), or null without buttons. */
export function barNeeds(buttons: readonly SeatButton[]): { min: number; want: number } | null {
  if (buttons.length === 0) return null;
  const sides = buttons.filter(isSide).length;
  const mains = buttons.length - sides;
  const gaps = (buttons.length - 1) * gapFor(buttons);
  // [least, comfortable] width of a main button: PASS alone is the biggest thing on the tile.
  const [least, comfortable] = mains > 1 ? [58, 78] : sides ? [72, 100] : [84, 120];
  return {
    min: mains * least + sides * 44 + gaps,
    want: mains * comfortable + sides * 56 + gaps,
  };
}

interface Props {
  index: number;
  seatId: SeatId;
  rotation: Rotation;
  view: SeatTimerView | undefined;
  buttons: readonly SeatButton[];
  w: number;
  h: number;
}

export function SeatActions({ index, seatId, rotation, view, buttons, w, h }: Props) {
  const dispatch = useGameStore((s) => s.dispatch);
  const bk = useBlockersUi(!!view && (view.canAttack || view.inWindow));
  const undo = useTimerUi((s) => (s.passUndo?.seatId === seatId ? s.passUndo : null));
  const gap = gapFor(buttons);
  const mains = buttons.filter((b) => !isSide(b)).length;
  const sideW = w >= 270 ? 96 : w >= 170 ? 58 : w >= 140 ? 48 : 44;
  const mainW =
    (w - (buttons.length - 1) * gap - (buttons.length - mains) * sideW) / Math.max(1, mains);

  const act = (run: () => void) => () => {
    const last = useTimerUi.getState().passUndo;
    if (last?.seatId === seatId && Date.now() - last.at < BOUNCE_MS) return;
    run();
  };

  return (
    <div
      className="flex size-full justify-center"
      style={{ gap }}
      data-testid={`seat-${index}-actions`}
    >
      {buttons.map((b) => {
        const box = { w: isSide(b) ? sideW : mainW, h };
        switch (b) {
          case "pass":
            return (
              <PassTurnButton
                key={b}
                index={index}
                seatId={seatId}
                rotation={rotation}
                hold={view?.passMode === "hold"}
                box={box}
              />
            );
          case "return":
            return (
              <ActionButton
                key={b}
                testId={`seat-${index}-return`}
                tone="accent"
                box={box}
                label={t("timer.returnToMe")}
                title={t("timer.resolveFirst")}
                icon={Undo2}
                onTap={act(() => dispatch({ type: "TIMER_RETURN_TO_ACTIVE" }))}
              />
            );
          case "passback":
            return (
              <ActionButton
                key={b}
                testId={`seat-${index}-passback`}
                tone="respond"
                box={box}
                label={t("timer.passBack")}
                short={t("timer.passBackShort")}
                icon={Undo2}
                onTap={act(() => dispatch({ type: "TIMER_PASS_BACK", seatId }))}
              />
            );
          case "respond":
            return (
              <ActionButton
                key={b}
                testId={`seat-${index}-respond`}
                tone="respondQuiet"
                box={box}
                label={t("timer.respond")}
                icon={Zap}
                onTap={act(() => dispatch({ type: "TIMER_RESPOND", seatId }))}
              />
            );
          case "undo":
            return (
              <ActionButton
                key={b}
                testId={`seat-${index}-undo-pass`}
                tone="quiet"
                box={box}
                label={t("common.undo")}
                hint={undo ? t("timer.undoPass", { name: undo.nextName }) : undefined}
                icon={Undo2}
                onTap={act(() => undo?.undo())}
              />
            );
          case "attack":
            return bk && <bk.AttackButton key={b} index={index} box={box} />;
          case "declared":
            return bk && <bk.DeclaredButton key={b} index={index} box={box} />;
        }
      })}
    </div>
  );
}

const TONES = {
  accent: "bg-accent text-accent-fg shadow-lg",
  respond: "bg-respond text-black shadow-lg",
  respondQuiet: "bg-black/60 text-respond ring-2 ring-respond/80 ring-inset",
  warning: "bg-warning text-black shadow-lg",
  quiet: "bg-black/60 text-white ring-2 ring-white/70 ring-inset",
} as const;

const base =
  "pointer-events-auto relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-[1.35rem] font-bold leading-none transition active:scale-[0.97] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white";

/** A bar button: icon and label side by side, or the icon above the label where it is narrow. */
export function ActionButton({
  testId,
  label,
  short = label,
  title,
  hint,
  icon: Icon,
  tone,
  box,
  onTap,
}: {
  testId: string;
  /** Accessible name, and the text on the button when it fits. */
  label: string;
  /** Text for a narrow button. */
  short?: string;
  title?: string;
  /** Says more than the label, for screen readers and as a tooltip. */
  hint?: string;
  icon: typeof Undo2;
  tone: keyof typeof TONES;
  box: { w: number; h: number };
  onTap: () => void;
}) {
  const px = Math.round(Math.max(14, Math.min(20, box.h * 0.32)));
  // Wide phone fonts need more room per letter (digitScale.ts; letters grow a little more).
  const letter = 1 / digitScale() ** 1.5;
  const inline = box.w >= 28 + px * 1.2 + label.length * px * 0.58 * letter;
  const text = inline || box.w >= label.length * 7.2 * letter + 8 ? label : short;
  return (
    <TapButton
      data-testid={testId}
      aria-label={hint ?? label}
      title={title ?? hint ?? label}
      onTap={onTap}
      className={cn(base, TONES[tone], inline ? "gap-1.5" : "flex-col gap-1")}
      style={{
        width: box.w,
        height: box.h,
        fontSize: inline ? px : Math.round(Math.max(12, Math.min(15, box.h * 0.22))),
      }}
    >
      <Icon aria-hidden size={inline ? Math.round(px * 1.15) : 17} strokeWidth={2.5} />
      <span className="whitespace-nowrap">{text}</span>
    </TapButton>
  );
}

/**
 * PASS TURN with the pass chime. For 3 s the seat that passed has an Undo in its action bar
 * (TMR-004). Shared by the button and the A11Y-005 keyboard shortcut on a focused seat.
 */
export function passTurnWithUndo(seatId: SeatId, withUndo = true): boolean {
  const r = passTurn();
  if (!r) return false;
  playTone("pass", "taps");
  if (withUndo) useTimerUi.getState().offerPassUndo({ seatId, ...r }, PASS_UNDO_MS);
  return true;
}

/** TMR-003/004: tap to pass, or hold for 600 ms when that setting is on. */
function PassTurnButton({
  index,
  seatId,
  rotation,
  hold,
  box,
}: {
  index: number;
  seatId: SeatId;
  rotation: Rotation;
  hold: boolean;
  box: { w: number; h: number };
}) {
  const show = useSnackbar((s) => s.show);
  const [holding, setHolding] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const gesture = useHold({
    delay: PASS_HOLD_MS,
    onPress: setHolding,
    onHold: () => passTurnWithUndo(seatId, false),
    onTap: () => {
      const r = btnRef.current?.getBoundingClientRect();
      const anchor: SnackAnchor = {
        rotation,
        ...(r ? { rect: { left: r.left, top: r.top, width: r.width, height: r.height } } : {}),
      };
      show({ message: t("timer.holdToPass"), durationMs: 2000, rotation, anchor });
    },
  });
  const maxPx = Math.min(26, Math.max(17, box.h * 0.4));
  // "PASS TURN" where it fits at a good size, else a big "PASS".
  const long = t("timer.pass");
  const fit = (s: string, icon: number) => ((box.w - 20 - icon) / (s.length * 0.72)) * digitScale();
  const full = fit(long, 30) >= 16;
  const icon = full || fit(t("timer.passShort"), 28) >= 16;
  const text = full ? long : t("timer.passShort");
  const px = Math.floor(Math.max(14, Math.min(maxPx, fit(text, icon ? 30 : 0))));
  const cls = cn(
    base,
    "gap-1.5 bg-white font-extrabold uppercase tracking-wide text-black shadow-lg",
  );
  const style = { width: box.w, height: box.h, fontSize: px };
  const inner = (
    <>
      {icon && <Hand aria-hidden size={Math.round(px * 1.2)} className="relative shrink-0" />}
      <span className="relative whitespace-nowrap">{text}</span>
    </>
  );
  if (!hold) {
    return (
      <TapButton
        data-testid={`seat-${index}-pass`}
        aria-label={long}
        className={cls}
        style={style}
        onTap={() => passTurnWithUndo(seatId)}
      >
        {inner}
      </TapButton>
    );
  }
  return (
    <button
      ref={btnRef}
      type="button"
      data-testid={`seat-${index}-pass`}
      data-hold="1"
      aria-label={t("timer.holdPass")}
      className={cls}
      style={style}
      {...gesture}
      onClick={(e) => {
        if (e.detail === 0) passTurnWithUndo(seatId); // keyboard: a press passes, with undo
      }}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-timer/60"
        style={{
          width: holding ? "100%" : "0%",
          transition: holding ? `width ${PASS_HOLD_MS}ms linear` : "none",
        }}
      />
      {inner}
    </button>
  );
}
