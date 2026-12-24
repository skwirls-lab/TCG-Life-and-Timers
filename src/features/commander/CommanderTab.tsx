"use client";
/**
 * Commander damage panel (SEAT-002, CMD-001..005): one card per opponent in table order (clockwise,
 * from the player's left), the player's own commander last. On a card: tap the value for +1, hold
 * it to keep adding, +5, −1, and "Add number" with a keypad. Every way goes through the same
 * action, so life follows when that option is on (CMD-004). Partners have a column each, because
 * the limit counts per commander (CMD-003).
 */
import { Keyboard, Skull, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { TapButton } from "@/components/ui/TapButton";
import {
  commanderDamageGrid,
  safeDelta,
  thresholdFor,
  type DamageCell,
  type Game,
  type Seat,
  type SeatId,
} from "@/engine";
import { artToCss } from "@/features/backgrounds/gradients";
import { AmountPad } from "@/features/seat/AmountPad";
import { useHold } from "@/lib/hooks/useHold";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import { cn } from "@/lib/ui/cn";
import { useDispatch, useGameStore } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { cellLevel, matrixCounter } from "./damage";

interface Props {
  game: Game;
  /** the seat whose menu is open: the damage TARGET */
  seatId: SeatId;
  /** Width of the panel's content, px. */
  width: number;
}

interface Group {
  seat: Seat;
  index: number;
  cells: DamageCell[];
}

/** While the value is held, +1 this often. */
const REPEAT_MS = 180;
const GAP = 8;
/** Narrowest card: two 44 px buttons side by side. */
const CARD_MIN = 104;

function commanderLabel(seat: Seat, i: number): string {
  return seat.commanders[i]?.trim() || t("seat.commander.fallback", { n: i + 1 });
}

/**
 * A partner's short name for the split cell: the part before the first comma ("Rowan, Scholar of
 * Sparks" → "Rowan"). Names without a comma are kept whole (the label wraps to two lines).
 */
export function shortCommanderName(name: string): string {
  const head = name.split(",")[0]?.trim();
  return head || name.trim();
}

/** Columns for `cells` cards: as few rows as fit `width`, evenly filled. */
export function damageColumns(cells: number, width: number): number {
  const most = Math.max(1, Math.min(cells, Math.floor((width + GAP) / (CARD_MIN + GAP))));
  return Math.ceil(cells / Math.ceil(cells / most));
}

export function CommanderTab({ game, seatId, width }: Props) {
  const dispatch = useDispatch();
  const def = matrixCounter(game);
  const [amountFor, setAmountFor] = useState<{ src: SeatId; idx: number } | null>(null);
  const groups = useMemo<Group[]>(() => {
    const cells = commanderDamageGrid(game, seatId, def?.id);
    const n = game.seats.length;
    const me = game.seats.findIndex((s) => s.id === seatId);
    // Clockwise from the player's left; their own commander comes round last.
    return game.seats.map((_, k) => {
      const index = (me + 1 + k) % n;
      const seat = game.seats[index]!;
      return { seat, index, cells: cells.filter((c) => c.sourceSeatId === seat.id) };
    });
  }, [game, seatId, def?.id]);
  if (!def) return null;
  const threshold = thresholdFor(game, def, seatId)?.value ?? null;

  const add = (src: SeatId, idx: number, delta: number) =>
    dispatch({
      type: "CMD_DAMAGE_ADD",
      counterId: def.id,
      targetSeatId: seatId,
      sourceSeatId: src,
      sourceIndex: idx,
      delta,
    });
  /** Held: stops before the point that would knock the player out (a tap goes on). */
  const addHeld = (src: SeatId, idx: number): boolean => {
    const g = useGameStore.getState().session?.game;
    const where = { counterId: def.id, seatId, sourceSeatId: src, sourceIndex: idx };
    if (!g || safeDelta(g, where, 1) !== 1) return false;
    add(src, idx, 1);
    return true;
  };

  const open = amountFor && groups.find((x) => x.seat.id === amountFor.src);
  const cell = open?.cells.find((c) => c.sourceIndex === amountFor?.idx);
  if (open && cell) {
    const who = cell.self ? t("seat.commander.own") : open.seat.name;
    return (
      <AmountPad
        testId="cmd-amount"
        title={t("seat.commander.from", {
          who:
            open.cells.length > 1 ? `${who} · ${commanderLabel(open.seat, cell.sourceIndex)}` : who,
        })}
        value={cell.value}
        onAdd={(n) => add(open.seat.id, cell.sourceIndex, n)}
        onSet={(v) => add(open.seat.id, cell.sourceIndex, v - cell.value)}
        onBack={() => setAmountFor(null)}
      />
    );
  }

  const count = groups.reduce((n, g) => n + g.cells.length, 0);
  const cols = Math.max(
    damageColumns(count, width),
    ...groups.map((g) => Math.min(g.cells.length, count)),
  );
  const cardW = (width - (cols - 1) * GAP) / cols;
  const rows = Math.ceil(count / cols);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div
        className="grid flex-1 auto-rows-fr gap-2"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        data-testid="cmd-grid"
      >
        {groups.map((g) => {
          const self = g.seat.id === seatId;
          const who = self ? t("seat.commander.own") : g.seat.name;
          const split = g.cells.length > 1;
          return (
            <section
              key={g.seat.id}
              aria-label={t("seat.commander.from", { who })}
              data-testid={`cmd-seat-${g.index}`}
              className="flex min-w-0 flex-col overflow-hidden rounded-2xl"
              style={{
                ...artToCss(g.seat.art, g.seat.color),
                gridColumn: `span ${g.cells.length}`,
              }}
            >
              <h3 className="truncate bg-black/70 px-2 py-1 text-center text-[0.95rem] font-semibold text-white">
                {who}
                {g.seat.eliminated && (
                  <Skull
                    role="img"
                    aria-label={t("board.seat.eliminated")}
                    className="ml-1.5 inline size-4 align-[-0.15em]"
                  />
                )}
              </h3>
              <div className="flex min-h-0 flex-1">
                {g.cells.map((c) => (
                  <DamageCard
                    key={c.sourceIndex}
                    id={`${g.index}-${c.sourceIndex}`}
                    who={who}
                    commander={split ? commanderLabel(g.seat, c.sourceIndex) : undefined}
                    value={c.value}
                    threshold={threshold}
                    oneRow={rows > 1 && cardW >= 150}
                    divided={c.sourceIndex > 0}
                    onAdd={(d) => add(g.seat.id, c.sourceIndex, d)}
                    onHold={() => addHeld(g.seat.id, c.sourceIndex)}
                    onAmount={() => setAmountFor({ src: g.seat.id, idx: c.sourceIndex })}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {/* Two rows on a panel turned to the side need the height themselves. */}
      {(rows === 1 || cardW < 150) && (
        <p className="shrink-0 text-center text-[0.8rem] leading-tight text-fg-muted">
          {threshold !== null
            ? t("seat.commander.help", { threshold })
            : t("seat.commander.helpNoThreshold")}
        </p>
      )}
    </div>
  );
}

const btn =
  "flex min-h-11 min-w-11 flex-1 items-center justify-center rounded-xl bg-black/55 px-1 text-lg font-bold tabular text-white transition active:bg-black/80 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-white";

function DamageCard({
  id,
  who,
  commander,
  value,
  threshold,
  oneRow,
  divided,
  onAdd,
  onHold,
  onAmount,
}: {
  /** `{seat index}-{commander index}` for the test ids. */
  id: string;
  who: string;
  /** Partners: which of the two. */
  commander?: string;
  value: number;
  threshold: number | null;
  /** −1, +5 and the keypad side by side (low cards). */
  oneRow: boolean;
  divided: boolean;
  onAdd: (delta: number) => void;
  /** Returns false to stop repeating. */
  onHold: () => boolean;
  onAmount: () => void;
}) {
  const delay = useSetting("holdDelayMs");
  const hold = useHold({ delay, repeat: REPEAT_MS, onTap: () => onAdd(1), onHold });
  const level = cellLevel(value, threshold);
  const from = commander ? `${who} · ${commander}` : who;
  const short = commander && shortCommanderName(commander);
  const amount = (
    <TapButton
      data-testid={`cmd-amount-${id}`}
      aria-label={t("seat.commander.amountFor", { who: from })}
      onTap={onAmount}
      className={cn(btn, !oneRow && "text-[0.9rem] font-semibold")}
    >
      {oneRow ? <Keyboard aria-hidden size={20} /> : t("seat.amount.open")}
    </TapButton>
  );
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col bg-black/35",
        divided && "border-l-2 border-white/40",
        level === "warning" && "bg-warning/75",
        level === "lethal" && "bg-danger/90",
      )}
    >
      <button
        type="button"
        data-testid={`cmd-cell-${id}`}
        data-level={level}
        data-value={value}
        className="flex min-h-16 flex-1 touch-none select-none flex-col items-center justify-center px-1 text-white transition active:bg-white/15 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        {...hold}
        onClick={(e) => {
          if (e.detail === 0) onAdd(1); // keyboard, screen reader
        }}
      >
        <span className="sr-only">{t("seat.commander.cellLabel", { who: from })}</span>
        {short && (
          <span
            aria-hidden
            title={commander}
            data-testid={`cmd-cell-${id}-name`}
            className="line-clamp-2 w-full break-words text-center text-sm font-semibold leading-tight [text-shadow:0_1px_2px_#000]"
          >
            {short}
          </span>
        )}
        <span className="flex items-center gap-1 text-5xl font-bold leading-none tabular [text-shadow:0_1px_4px_#000]">
          {/* A11Y-004: near-lethal / lethal is not shown by colour alone. */}
          {level === "warning" && (
            <TriangleAlert
              role="img"
              aria-label={t("seat.commander.warning")}
              data-testid={`cmd-cell-${id}-warning`}
              className="size-6"
            />
          )}
          {level === "lethal" && (
            <Skull
              role="img"
              aria-label={t("seat.commander.lethal")}
              data-testid={`cmd-cell-${id}-lethal`}
              className="size-6"
            />
          )}
          {value}
        </span>
      </button>
      <div className="flex shrink-0 flex-col gap-1 p-1">
        <div className="flex gap-1">
          <TapButton
            data-testid={`cmd-minus-${id}`}
            aria-label={t("seat.commander.minus", { who: from })}
            disabled={value === 0}
            onTap={() => onAdd(-1)}
            className={btn}
          >
            −1
          </TapButton>
          <TapButton
            data-testid={`cmd-plus5-${id}`}
            aria-label={t("seat.commander.plus5", { who: from })}
            onTap={() => onAdd(5)}
            className={btn}
          >
            +5
          </TapButton>
          {oneRow && amount}
        </div>
        {!oneRow && <div className="flex">{amount}</div>}
      </div>
    </div>
  );
}
