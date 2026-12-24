"use client";
/**
 * Seat tile (T1.7) — PRD §8.1 anatomy, LAY-007/008, LIFE-001..006, INP-001..004/006/008/009.
 *
 * Everything inside the RotatedContainer is laid out in the seat player's own frame, so "+" is
 * always on the player's right (wide tiles) or toward the top (tall tiles), whatever the rotation.
 * Each half owns its own `useHold` pointer tracker, so many seats can be pressed at once (INP-001).
 * Subscribes only to its own seat slice (PERF-002).
 */
import { Minus, Play, Plus, Skull, Trophy } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RotatedContainer } from "@/components/ui/RotatedContainer";
import {
  counterValue,
  nextHitLoses,
  primaryCounter,
  safeDelta,
  tracksTurns,
  type Game,
  type Seat,
} from "@/engine";
import { thresholdFor } from "@/engine/thresholds";
import type { MiniGrid as MiniGridPlacement } from "@/engine/layout";
import { TapButton } from "@/components/ui/TapButton";
import { useHold } from "@/lib/hooks/useHold";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import type { Rotation } from "@/lib/ui/rotation";
import { SWIPE_MIN_PX } from "@/lib/ui/swipe";
import { useDispatch, useGameStore, useGameValue, useSeat } from "@/state/gameStore";
// TIMER-UI: the seat's clock, and its action bar (PASS TURN / Respond / Pass back / …).
import { SeatActions, barNeeds, passTurnWithUndo, seatButtons } from "@/features/timer/SeatActions";
import { ClockFrame, SeatClock } from "@/features/timer/SeatClock";
import { clockChars, seatTimerView } from "@/features/timer/model";
import { useTimerUi } from "@/features/timer/timerUi";
import { useSetting } from "@/state/settingsStore";
import { shouldOpenCalculator } from "@/features/calculator/calc";
import { ArtBackground } from "@/features/art/ArtBackground";
import { Badges, useBadges } from "./Badges";
import { HOLD_REPEAT_MS, formatDelta, formatValue, pipLayout } from "./boardHelpers";
import { useBoardUi } from "./boardStore";
import { reducedMotion, tapFeedback } from "./feedback";
import { DamageChip, QuickCmdGrid, TileMiniGrid } from "./MiniGrid";
import type { SeatLook } from "./useSeatLooks";
import { notchRow, type NotchRow } from "./notch";
import { INK, TILE_PAD, tileLayout } from "./tileLayout";
import { useSwipe } from "./useSwipe";
import { firstMarkerKey, formatCause } from "@/features/game-flow/flow";
import { useFlowUi } from "@/features/game-flow/flowUi";
import { TEST_HOOKS_ENABLED } from "@/state/testHooksFlag";

export interface SeatTileProps {
  index: number;
  seatId: string;
  rotation: Rotation;
  /** Tile size in px as its player sees it. */
  frameW: number;
  frameH: number;
  /** Commander damage: the seats as they sit, and (5, 7 players) a two-row version. */
  grids: MiniGridPlacement[];
  looks: SeatLook[];
  showMiniGrid: boolean;
  /** MENU: where the center menu button cuts into the name row ([from, to] px, player frame). */
  notch?: readonly [number, number] | null;
}

/**
 * An eliminated seat keeps the bar's place for the cause and the "… eliminated · Undo" message; the
 * winner's says so there.
 */
const OUT_BAR = { min: 110, want: 170 };

function selectView(seat: Seat, game: Game) {
  const primary = primaryCounter(game.preset);
  const rule = thresholdFor(game, primary, seat.id);
  const pips =
    primary.display === "pips" && typeof primary.max === "number" && Number.isFinite(primary.max)
      ? primary.max
      : 0;
  return {
    pips,
    // A-10 (PRE-013): a labelled limit ("Base HP 28") is shown under the number.
    limitLabel: rule?.label ?? "",
    limitValue: rule?.value ?? 0,
    // One Piece, Digimon, Sorcery: 0 is still alive, and the tile says so.
    lastStand: nextHitLoses(game, seat.id),
    name: seat.name,
    color: seat.color,
    art: seat.art,
    contrast: seat.contrast,
    eliminated: seat.eliminated,
    // Why somebody is out, in the place of their action bar.
    cause: seat.eliminatedCause ? formatCause(game, seat.id, seat.eliminatedCause) : "",
    primaryId: primary.id,
    primaryName: primary.name,
    step: primary.step,
    holdStep: primary.holdStep ?? primary.step * 10,
    value: counterValue(game, primary.id, seat.id),
    winner: game.result?.winners.includes(seat.id) ?? false,
    active: tracksTurns(game) && game.status !== "ended" && game.turn.activeSeat === seat.id,
  };
}

export const SeatTile = memo(function SeatTile({
  index,
  seatId,
  rotation,
  frameW,
  frameH,
  grids,
  looks,
  showMiniGrid,
  notch = null,
}: SeatTileProps) {
  const view = useSeat(seatId, selectView);
  const dispatch = useDispatch();
  const openMenu = useBoardUi((s) => s.openMenu);
  const cmdMode = useBoardUi((s) => s.cmdMode);
  const cardLayout = useSetting("cardLayout");
  const tapZones = useSetting("tapZones");
  const holdDelay = useSetting("holdDelayMs");
  const holdRepeat = useSetting("holdRepeat");
  const bubbleMs = useSetting("bubbleMs");
  const swipeOn = useSetting("swipe");
  const timer = useSeat(seatId, (_s, g) => seatTimerView(g, seatId));
  const longClock = useSeat(seatId, (_s, g) => clockChars(g, seatId)) ?? 0;
  const undoPass = useTimerUi((s) => s.passUndo?.seatId === seatId);
  const badges = useBadges(seatId);
  const splitCols = useSplitColumns(grids, looks, showMiniGrid);
  const firstMarker = useFirstMarker(seatId);
  // INP-007: tapping the number opens the calculator for high-total presets (Yu-Gi-Oh! LP).
  const calcOn = useGameValue((g) => shouldOpenCalculator(g.preset, g.options)) ?? false;
  const openCalc = useBoardUi((s) => s.openCalc);

  // INP-006 pending-change bubble (the engine batches the history entry itself).
  const [bubble, setBubble] = useState(0);
  const bubbleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numberRef = useRef<HTMLSpanElement>(null);
  useEffect(
    () => () => {
      if (bubbleTimer.current) clearTimeout(bubbleTimer.current);
    },
    [],
  );

  const primaryId = view?.primaryId;
  const change = useCallback(
    (delta: number) => {
      if (!primaryId) return;
      dispatch({ type: "COUNTER_ADD", counterId: primaryId, seatId, delta });
      setBubble((b) => b + delta);
      if (bubbleTimer.current) clearTimeout(bubbleTimer.current);
      bubbleTimer.current = setTimeout(() => setBubble(0), bubbleMs);
      tapFeedback(numberRef.current);
    },
    [dispatch, primaryId, seatId, bubbleMs],
  );

  const step = view?.step ?? 1;
  const holdStep = view?.holdStep ?? 10;
  const repeat = HOLD_REPEAT_MS[holdRepeat];
  /** INP-004: a held button stops where the next step would decide the game (LIFE-004). */
  const holdChange = (delta: number): boolean => {
    const game = useGameStore.getState().session?.game;
    if (!game || !primaryId) return false;
    const safe = safeDelta(game, { counterId: primaryId, seatId }, delta);
    if (safe !== 0) change(safe);
    return safe === delta;
  };
  // INP-005: with swipes on, a longer movement belongs to the swipe.
  const cancelMove = swipeOn
    ? (dx: number, dy: number) => Math.hypot(dx, dy) >= SWIPE_MIN_PX
    : undefined;
  const plus = useHold({
    delay: holdDelay,
    repeat,
    onTap: () => change(step),
    onHold: () => holdChange(holdStep),
    cancelMove,
  });
  const minus = useHold({
    delay: holdDelay,
    repeat,
    onTap: () => change(-step),
    onHold: () => holdChange(-holdStep),
    cancelMove,
  });

  const valueText = view ? formatValue(view.value) : "";
  const big = cardLayout === "bigFont";
  const halves = tapZones === "halves";
  const showDetails = cardLayout === "default";
  const buttons = seatButtons(timer, undoPass);
  const clockLen = timer?.clocks ? longClock : 0;
  const turnChip = !!timer?.show && !timer.clocks && timer.isTurn;
  const notchKey = notch?.join();
  const barKey = buttons.join();
  const out = !!view && (view.eliminated || view.winner);
  const l = useMemo(
    () =>
      tileLayout({
        w: frameW,
        h: frameH,
        chars: valueText.length,
        big,
        grids:
          showMiniGrid && showDetails
            ? grids.map((g, k) => ({ cols: g.cols, rows: g.rows, split: splitCols[k] ?? 0 }))
            : [],
        badges: showDetails ? badges.length : 0,
        clockChars: clockLen,
        bar: out ? OUT_BAR : barNeeds(barKey ? (barKey.split(",") as typeof buttons) : []),
        label: !!view && (!!view.limitLabel || view.lastStand),
        notch: notchKey ? (notchKey.split(",").map(Number) as [number, number]) : null,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `view` only through the label flag
    [
      frameW,
      frameH,
      valueText.length,
      big,
      showMiniGrid,
      showDetails,
      grids,
      splitCols,
      badges.length,
      clockLen,
      barKey,
      out,
      view?.limitLabel,
      view?.lastStand,
      notchKey,
    ],
  );
  const { wide } = l;
  // No room for "▶ 1st" between name and clock: the name itself lights up.
  const markName = firstMarker && l.clockAt === "top" && frameW < 300;

  // INP-005: a vertical swipe (in this player's frame) between the name pill and the bottom row.
  const swipe = useSwipe({
    enabled: swipeOn && !cmdMode && !!view,
    rotation,
    top: l.topH,
    bottom: l.number.y + l.number.h,
    onSwipe: (dir) => change(dir === "up" ? step : -step),
  });

  if (!view) return null;

  // A11Y-005: arrows adjust the focused seat (Shift = hold step); Space/Enter passes the turn when
  // it is this seat's; R responds (timers). Arrows also work from the seat's own buttons.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (cmdMode || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "ArrowUp" || k === "ArrowRight" || k === "ArrowDown" || k === "ArrowLeft") {
      e.preventDefault();
      const amount = e.shiftKey ? holdStep : step;
      change(k === "ArrowUp" || k === "ArrowRight" ? amount : -amount);
      return;
    }
    if (e.target !== e.currentTarget) return;
    if ((k === " " || k === "Enter") && timer?.canPass) {
      e.preventDefault();
      passTurnWithUndo(seatId);
    } else if ((k === "r" || k === "R") && timer?.canRespond) {
      e.preventDefault();
      dispatch({ type: "TIMER_RESPOND", seatId });
    }
  };
  const openSeat = () => openMenu({ seatId, tab: "player", rotation });
  const openDamage = () => openMenu({ seatId, tab: "commander", rotation });
  const zoneLabel = (kind: "plus" | "minus") =>
    t(kind === "plus" ? "board.seat.increase" : "board.seat.decrease", {
      name: view.name,
      counter: view.primaryName,
      value: valueText,
    });

  const zone = (kind: "plus" | "minus") => {
    const hold = kind === "plus" ? plus : minus;
    const d = kind === "plus" ? step : -step;
    const pos = wide
      ? kind === "plus"
        ? "inset-y-0 right-0 w-1/2"
        : "inset-y-0 left-0 w-1/2"
      : kind === "plus"
        ? "inset-x-0 top-0 h-1/2"
        : "inset-x-0 bottom-0 h-1/2";
    if (!halves) return null;
    return (
      <button
        type="button"
        data-testid={`seat-${index}-${kind}`}
        aria-label={zoneLabel(kind)}
        className={cn("absolute outline-none focus-visible:bg-white/10", pos)}
        {...hold}
        onClick={(e) => {
          if (e.detail === 0) change(d); // keyboard activation
        }}
      />
    );
  };

  const glyph = (kind: "plus" | "minus") => {
    const Icon = kind === "plus" ? Plus : Minus;
    const { cx, cy, size } = l[kind];
    const box = halves ? size : Math.max(48, size);
    const style = { left: cx - box / 2, top: cy - box / 2, width: box, height: box };
    if (halves) {
      return (
        <span
          aria-hidden
          data-testid={`seat-${index}-glyph-${kind}`}
          className="absolute text-white/75"
          style={style}
        >
          <Icon className="size-full" strokeWidth={2.5} />
        </span>
      );
    }
    const hold = kind === "plus" ? plus : minus;
    const d = kind === "plus" ? step : -step;
    return (
      <button
        type="button"
        data-testid={`seat-${index}-${kind}`}
        aria-label={zoneLabel(kind)}
        className="pointer-events-auto absolute flex items-center justify-center rounded-full bg-black/45 text-white"
        style={style}
        {...hold}
        onClick={(e) => {
          if (e.detail === 0) change(d);
        }}
      >
        <Icon className="size-3/5" strokeWidth={2.5} />
      </button>
    );
  };

  return (
    <RotatedContainer
      rotation={rotation}
      testId={`seat-${index}`}
      className={cn(
        "size-full rounded-tile bg-surface",
        "focus-visible:outline-solid focus-visible:outline-4 focus-visible:-outline-offset-4 focus-visible:outline-white",
        (view.active || firstMarker) && "ring-4 ring-accent",
      )}
      tabIndex={0}
      role="group"
      aria-label={t(view.active ? "board.seat.groupTurn" : "board.seat.group", {
        name: view.name,
        counter: view.primaryName,
        value: valueText,
      })}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Space Enter R"
      data-active={view.active || undefined}
      onKeyDown={onKeyDown}
    >
      <div
        className="absolute inset-0 overflow-hidden rounded-tile [container-type:size]"
        data-seat-id={seatId}
        data-eliminated={view.eliminated || undefined}
        {...swipe}
      >
        {/* Background art + scrim (LAY-007, SET-003 contrast) */}
        <ArtBackground
          art={view.art}
          fallbackColor={view.color}
          className={cn("absolute inset-0", view.eliminated && "grayscale brightness-75")}
          testId={`seat-${index}-art`}
        />
        <div
          aria-hidden
          className={cn("absolute inset-0", view.contrast ? "bg-black/60" : "bg-black/30")}
        />
        {/* LIFE-004: skull watermark behind the number; the seat stays interactive. */}
        {view.eliminated && (
          <div
            data-testid={`seat-${index}-eliminated`}
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <Skull
              role="img"
              aria-label={t("board.seat.eliminated")}
              className="size-[min(78cqh,78cqw)] text-black/45"
              strokeWidth={1.75}
            />
          </div>
        )}

        {cmdMode && showMiniGrid ? (
          <div className="absolute inset-0 flex flex-col gap-1 p-2">
            {/* Name and life; the Done button in the middle of the table may cut into the row. */}
            <div className="relative h-7 shrink-0 text-white">
              <TopRow
                notch={notchRow(notch, frameW)}
                height={28}
                name={
                  <span className="min-w-0 truncate pl-1.5 text-sm font-semibold">{view.name}</span>
                }
                mark={null}
                clock={
                  <span
                    data-testid={`seat-${index}-value`}
                    className="shrink-0 pr-1.5 text-xl font-bold tabular"
                  >
                    {valueText}
                  </span>
                }
              />
            </div>
            <div className="min-h-0 flex-1">
              <QuickCmdGrid index={index} seatId={seatId} grid={grids[0]!} looks={looks} />
            </div>
          </div>
        ) : (
          <>
            {zone("minus")}
            {zone("plus")}
            <div
              className={cn(
                "pointer-events-none absolute inset-0 text-white",
                view.contrast && "[text-shadow:0_0_3px_#000,0_0_8px_#000]",
              )}
            >
              {glyph("minus")}
              {glyph("plus")}
              {/* Name (opens the seat menu; INP-009 visually distinct from the +/− zones), the
                  first-player mark, and the clock where it fits beside them. The center menu
                  button may cut into this row (`notch`): go around it. */}
              <TopRow
                notch={notchRow(notch, frameW)}
                height={l.topH}
                name={
                  <TapButton
                    data-testid={`seat-${index}-name`}
                    aria-label={t("board.seat.menu", { name: view.name })}
                    onTap={openSeat}
                    className="pointer-events-auto flex h-full min-w-12 max-w-full items-center justify-center focus-visible:outline-2 focus-visible:outline-white"
                  >
                    <span
                      className={cn(
                        "max-w-full truncate rounded-full font-semibold",
                        markName ? "bg-accent text-accent-fg" : "bg-black/60",
                        l.namePx < 14 ? "px-2.5 py-1" : "px-3.5 py-1",
                      )}
                      style={{ fontSize: l.namePx }}
                    >
                      {view.name}
                    </span>
                    {markName && (
                      <span data-testid={`seat-${index}-first`} role="status" className="sr-only">
                        {t("board.seat.goesFirstLabel", { name: view.name })}
                      </span>
                    )}
                  </TapButton>
                }
                mark={
                  firstMarker &&
                  !markName && (
                    <FirstMark
                      index={index}
                      name={view.name}
                      short={frameW < 300 || !!notch || l.clockAt === "top" || turnChip}
                    />
                  )
                }
                clock={
                  timer?.show &&
                  (l.clockAt === "top" || turnChip) && (
                    <SeatClock
                      index={index}
                      seatId={seatId}
                      view={timer}
                      px={l.clockPx}
                      restPx={l.restPx}
                      icon={l.clockIcon}
                      room={l.clockRoom}
                      height={l.topH - 5}
                      peekTop={l.topH + 2}
                    />
                  )
                }
              />
              {/* Primary number (LIFE-001, LAY-008) */}
              <div
                className="absolute flex items-center justify-center"
                style={{
                  left: l.number.x,
                  top: l.number.y,
                  width: l.number.w,
                  height: l.number.h,
                }}
              >
                {view.pips > 0 ? (
                  <Pips
                    index={index}
                    value={view.value}
                    max={view.pips}
                    name={view.primaryName}
                    w={l.number.w}
                    h={l.number.h}
                    numberRef={numberRef}
                    valueText={valueText}
                  />
                ) : (
                  <span
                    ref={numberRef}
                    data-testid={`seat-${index}-value`}
                    className="block whitespace-nowrap font-bold tabular tracking-tight [text-shadow:0_2px_10px_rgb(0_0_0/0.45)]"
                    style={{ fontSize: l.fontPx, lineHeight: INK }}
                  >
                    {valueText}
                  </span>
                )}
                {calcOn && (
                  <TapButton
                    data-testid={`seat-${index}-calc`}
                    aria-label={t("board.calc.open", { name: view.name })}
                    className="pointer-events-auto absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-accent"
                    onTap={() => openCalc({ seatId, rotation })}
                  />
                )}
              </div>
              {l.label && (
                <div
                  className="absolute flex items-end justify-center"
                  style={{ left: l.label.x, top: l.label.y, width: l.label.w, height: l.label.h }}
                >
                  <span
                    data-testid={`seat-${index}-limit`}
                    className={cn(
                      "whitespace-nowrap rounded-full px-2.5 font-semibold leading-normal",
                      view.lastStand ? "bg-warning font-bold text-black" : "bg-black/55",
                    )}
                    style={{ fontSize: l.labelPx }}
                  >
                    {view.lastStand
                      ? t("engine.nextHitLoses")
                      : t("board.seat.limit", { label: view.limitLabel, value: view.limitValue })}
                  </span>
                </div>
              )}
              {/* INP-006: the running change takes the place of the − or + it came from. */}
              {bubble !== 0 && (
                <Bubble
                  index={index}
                  delta={bubble}
                  spot={l[bubble > 0 ? "plus" : "minus"]}
                  frameW={frameW}
                />
              )}
              {l.band && timer && (
                <div
                  className="absolute flex items-center justify-center"
                  style={{ left: l.band.x, top: l.band.y, width: l.band.w, height: l.band.h }}
                >
                  <SeatClock
                    index={index}
                    seatId={seatId}
                    view={timer}
                    px={l.clockPx}
                    restPx={l.restPx}
                    icon={l.clockIcon}
                    room={l.clockRoom}
                    height={l.band.h - 5}
                    peekTop={-Math.min(76, l.number.h)}
                  />
                </div>
              )}
              {l.grid && (
                <TileMiniGrid
                  index={index}
                  seatId={seatId}
                  grid={grids[l.gridShape]!}
                  looks={looks}
                  cellPx={l.cellPx}
                  box={l.grid}
                  onOpen={openDamage}
                />
              )}
              {l.damageChip && (
                <DamageChip
                  index={index}
                  seatId={seatId}
                  looks={looks}
                  box={l.damageChip}
                  onOpen={openDamage}
                />
              )}
              {l.badges && (
                <Badges
                  index={index}
                  badges={badges}
                  box={l.badges}
                  slots={l.badgeSlots}
                  onOpen={(counterId) =>
                    openMenu({
                      seatId,
                      tab: "counters",
                      rotation,
                      ...(counterId ? { focusCounterId: counterId } : {}),
                    })
                  }
                />
              )}
              {l.bar && (
                <div
                  className="absolute"
                  style={{ left: l.bar.x, top: l.bar.y, width: l.bar.w, height: l.bar.h }}
                >
                  {out ? (
                    <p
                      data-testid={`seat-${index}-out`}
                      className={cn(
                        "flex size-full items-center justify-center gap-1.5 rounded-[1.35rem] px-3 text-center text-sm font-semibold leading-tight",
                        view.winner ? "bg-warning font-extrabold text-black" : "bg-black/45",
                      )}
                    >
                      {view.winner ? (
                        <>
                          <Trophy aria-hidden size={20} className="shrink-0" />
                          <span className="text-lg uppercase tracking-wide">
                            {t("board.seat.winner")}
                          </span>
                        </>
                      ) : (
                        <>
                          <Skull aria-hidden size={16} className="shrink-0" />
                          <span className="line-clamp-2">
                            {view.cause || t("board.seat.eliminated")}
                          </span>
                        </>
                      )}
                    </p>
                  ) : (
                    <SeatActions
                      index={index}
                      seatId={seatId}
                      rotation={rotation}
                      view={timer}
                      buttons={buttons}
                      w={l.bar.w}
                      h={l.bar.h}
                    />
                  )}
                </div>
              )}
              {timer?.clocks && (
                <ClockFrame
                  index={index}
                  seatId={seatId}
                  holding={timer.holding}
                  responder={timer.isTop}
                />
              )}
            </div>
          </>
        )}
        {view.winner && <WinnerOverlay index={index} />}
      </div>
    </RotatedContainer>
  );
});

const CONFETTI = Array.from({ length: 18 }, (_, i) => i);

/** LIFE-005 winner frame with a few seconds of confetti (none when motion is reduced). */
function WinnerOverlay({ index }: { index: number }) {
  const [animate] = useState(() => !reducedMotion());
  return (
    <div
      data-testid={`seat-${index}-winner`}
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-tile ring-4 ring-warning ring-inset"
    >
      {animate &&
        CONFETTI.map((i) => (
          <span
            key={i}
            aria-hidden
            className="board-confetti absolute top-0 block size-2 rounded-[2px]"
            style={{
              left: `${(i * 37) % 100}%`,
              background: ["#facc15", "#f472b6", "#38bdf8", "#34d399"][i % 4],
              animationDelay: `${(i % 6) * 0.25}s`,
            }}
          />
        ))}
    </div>
  );
}

/**
 * §10.5 pips display (`display: "pips"`, e.g. FFTCG damage): `max` slots that fill up, with the
 * count underneath. The whole group reads "Damage 3 of 7" to assistive tech.
 */
function Pips({
  index,
  value,
  max,
  name,
  w,
  h,
  numberRef,
  valueText,
}: {
  index: number;
  value: number;
  max: number;
  name: string;
  w: number;
  h: number;
  numberRef: React.RefObject<HTMLSpanElement | null>;
  valueText: string;
}) {
  const countPx = Math.round(Math.max(14, Math.min(40, h * 0.2)));
  const pl = pipLayout(max, Math.max(16, w), Math.max(16, h - countPx * 1.3));
  const filled = Math.max(0, Math.min(max, value));
  return (
    <div
      role="img"
      aria-label={t("board.seat.pips", { name, value, max })}
      data-testid={`seat-${index}-pips`}
      data-value={value}
      data-max={max}
      className="flex flex-col items-center"
      style={{ gap: Math.round(countPx * 0.3) }}
    >
      <div
        aria-hidden
        className="grid justify-center"
        style={{
          gridTemplateColumns: `repeat(${pl.cols}, ${pl.d}px)`,
          gap: pl.gap,
        }}
      >
        {Array.from({ length: max }, (_, k) => (
          <span
            key={k}
            data-testid={`seat-${index}-pip-${k}`}
            data-filled={k < filled ? "1" : "0"}
            className={cn(
              "block rounded-full border-[3px] shadow",
              k < filled ? "border-white bg-white" : "border-white/70 bg-black/30",
            )}
            style={{ width: pl.d, height: pl.d }}
          />
        ))}
      </div>
      <span aria-hidden className="font-bold leading-none tabular" style={{ fontSize: countPx }}>
        <span ref={numberRef} data-testid={`seat-${index}-value`}>
          {valueText}
        </span>
        <span className="opacity-70">{` / ${max}`}</span>
      </span>
    </div>
  );
}

const FIRST_MARKER_MS = 10_000;

/**
 * A-1 (GAME-011, LIFE-006): the starter's tile says "goes first" (even with turn tracking off)
 * until anyone changes a counter, the turn passes, or 10 s after the announcement closed.
 */
function useFirstMarker(seatId: string): boolean {
  const raw = useSeat(seatId, (_s, g) => firstMarkerKey(g, seatId)) ?? "";
  const [key, announcing] = raw.split("|");
  const testSkip =
    TEST_HOOKS_ENABLED &&
    typeof window !== "undefined" &&
    !!key &&
    window.__tcgSkipAnnounceGame === key.split(":")[0];
  const overlayUp = useFlowUi((s) => !!key && announcing === "1" && !s.announced.includes(key));
  const waiting = overlayUp && !testSkip;
  const done = useFlowUi((s) => !!key && s.markersDone.includes(key));
  const markerDone = useFlowUi((s) => s.markerDone);
  useEffect(() => {
    if (!key || done || waiting) return;
    const timer = setTimeout(() => markerDone(key), FIRST_MARKER_MS);
    return () => clearTimeout(timer);
  }, [key, done, waiting, markerDone]);
  return !!key && !done;
}

/** How many columns of each grid hold a partner pair with damage ("14 | 12"). */
function useSplitColumns(
  grids: readonly MiniGridPlacement[],
  looks: readonly SeatLook[],
  on: boolean,
): number[] {
  // PERF-002: a string, so a tile only renders again when its own damage splits a column.
  const pairs = useGameValue((g) =>
    on ? g.seats.map((s) => (s.commanders.length > 1 ? s.id : "")).join() : "",
  );
  return useMemo(() => {
    const two = new Set((pairs ?? "").split(",").filter(Boolean));
    if (two.size === 0) return grids.map(() => 0);
    return grids.map(
      (g) =>
        new Set(g.cells.filter((c) => two.has(looks[c.index]?.id ?? "")).map((c) => c.col)).size,
    );
  }, [pairs, grids, looks]);
}

/** INP-006 pending change ("+3"). */
function Bubble({
  index,
  delta,
  spot,
  frameW,
}: {
  index: number;
  delta: number;
  spot: { cx: number; cy: number; size: number };
  frameW: number;
}) {
  const text = formatDelta(delta);
  const px = Math.round(Math.max(16, Math.min(28, spot.size * 0.7)));
  const w = Math.max(44, text.length * px * 0.62 + 18);
  return (
    <span
      data-testid={`seat-${index}-bubble`}
      aria-hidden
      className={cn(
        "absolute z-10 flex items-center justify-center rounded-full font-bold tabular shadow-lg",
        delta > 0 ? "bg-success text-black" : "bg-danger text-white",
      )}
      style={{
        fontSize: px,
        width: w,
        height: px * 1.5,
        left: Math.max(4, Math.min(frameW - w - 4, spot.cx - w / 2)),
        top: spot.cy - px * 0.75,
      }}
    >
      {text}
    </span>
  );
}

/** A-1: who starts. */
function FirstMark({ index, name, short }: { index: number; name: string; short: boolean }) {
  return (
    <span
      data-testid={`seat-${index}-first`}
      role="status"
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-accent px-2 py-1 text-xs font-bold text-accent-fg shadow"
    >
      <span className="sr-only">{t("board.seat.goesFirstLabel", { name })}</span>
      <Play aria-hidden size={11} fill="currentColor" className="shrink-0" />
      <span aria-hidden>{t(short ? "board.seat.goesFirstShort" : "board.seat.goesFirst")}</span>
    </span>
  );
}

/**
 * The tile's top row. Without a clock the name is centred; with one the name is on the player's
 * left and the clock on their right. The center menu button cutting in (MENU) splits the row
 * around it, or pads one end.
 */
function TopRow({
  notch,
  height,
  name,
  mark,
  clock,
}: {
  notch: NotchRow;
  height: number;
  name: React.ReactNode;
  mark: React.ReactNode;
  clock: React.ReactNode;
}) {
  if (notch.kind === "split") {
    return (
      <div
        className="absolute inset-x-0 top-0 flex items-center"
        style={{ height }}
        data-notch="split"
      >
        <div
          className="flex h-full min-w-0 shrink-0 items-center justify-center gap-1"
          style={{ width: notch.from, paddingLeft: TILE_PAD, paddingRight: 2 }}
        >
          {name}
          {clock && mark}
        </div>
        <div aria-hidden className="h-full shrink-0" style={{ width: notch.to - notch.from }} />
        <div
          className="flex h-full min-w-0 flex-1 items-center justify-center"
          style={{ paddingRight: TILE_PAD }}
        >
          {clock || mark}
        </div>
      </div>
    );
  }
  const cut = (s: "left" | "right") =>
    notch.kind === "pad" && notch.side === s ? Math.max(TILE_PAD, notch.pad) : TILE_PAD;
  return (
    <div
      className="absolute inset-x-0 top-0 flex items-center justify-center gap-1.5"
      style={{ height, paddingLeft: cut("left"), paddingRight: cut("right") }}
      data-notch={notch.kind === "pad" ? "pad" : undefined}
    >
      {clock ? (
        <div className="flex h-full min-w-0 flex-1 items-center justify-start gap-1">
          {name}
          {mark}
        </div>
      ) : (
        <>
          {name}
          {mark}
        </>
      )}
      {clock}
    </div>
  );
}
