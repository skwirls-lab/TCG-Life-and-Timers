"use client";
/**
 * Players & layout (LAY-001, LAY-003, LAY-009, SET-011, CMD-006): who is at the table, with
 * somebody joining or leaving without a reset; the seating layouts; the quick commander-damage
 * mode; and a new game with another number of players (after a confirm).
 */
import { Swords, UserMinus, UserPlus } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ChipRow, type ChipOption } from "@/components/ui/ChipRow";
import { HoldButton } from "@/components/ui/HoldButton";
import { Sheet } from "@/components/ui/Sheet";
import { TapButton } from "@/components/ui/TapButton";
import { LockBadge } from "@/components/ui/LockBadge";
import { SnackbarDock, useSnackbar } from "@/components/ui/Snackbar";
import { canAddSeat, canRemoveSeat } from "@/engine";
import { getLayout, layoutVariants, type BoardLayout } from "@/engine/layout";
import { t, type MessageKey } from "@/lib/i18n";
import "@/lib/i18n/scoped/table";
import { cn } from "@/lib/ui/cn";
// PAY (T7.1): 7–8 players are Pro (§17.2); a locked chip opens the paywall.
import { openPaywall } from "@/lib/entitlements/paywall";
import { useCan } from "@/lib/entitlements/store";
import { FREE_MAX_PLAYERS } from "@/lib/entitlements/features";
import { useGameValue } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { afterOverlayClose } from "@/features/settings/afterOverlayClose";
import { addPlayer, changePlayerCount, removePlayer, setLayoutVariant } from "./boardActions";
import { hasCommanderDamage } from "./boardHelpers";
import { useBoardUi } from "./boardStore";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function PlayersSheet({ open, onClose }: Props) {
  const info = useGameValue((g) => ({
    players: g.seats.length,
    layoutId: g.layoutId,
    min: g.preset.minPlayers,
    max: g.preset.maxPlayers,
    cmd: hasCommanderDamage(g),
    canAdd: canAddSeat(g),
    canRemove: canRemoveSeat(g) && g.seats.length > Math.max(2, g.preset.minPlayers),
  }));
  const seatsKey = useGameValue((g) =>
    JSON.stringify(g.seats.map((s) => [s.id, s.name, s.color, s.eliminated])),
  );
  /** Somebody about to be taken out of the game. */
  const [leaving, setLeaving] = useState<string | null>(null);
  const confirmStyle = useSetting("confirmStyle");
  const can78 = useCan("players7to8");
  const setCmdMode = useBoardUi((s) => s.setCmdMode);
  const [pending, setPending] = useState<number | null>(null);
  const [variant, setVariant] = useState<string | null>(null);

  const seats = JSON.parse(seatsKey ?? "[]") as [string, string, string, boolean][];
  // One offer at a time, inside this sheet; the menu's Undo has it afterwards.
  const offer = useRef<number | null>(null);
  const dropOffer = () => {
    if (offer.current !== null) useSnackbar.getState().dismiss(offer.current);
    offer.current = null;
  };
  const offerUndo = (done: { message: string; undo: () => void } | null) => {
    if (!done) return;
    dropOffer();
    offer.current = useSnackbar.getState().show({
      message: done.message,
      actionLabel: t("common.undo"),
      durationMs: 5000,
      onAction: done.undo,
    });
  };
  const add = () => {
    if (info && info.players >= FREE_MAX_PLAYERS && !can78) return openPaywall("players7to8");
    offerUndo(addPlayer());
  };
  const remove = (seatId: string) => {
    setLeaving(null);
    offerUndo(removePlayer(seatId));
  };

  const close = () => {
    dropOffer();
    setLeaving(null);
    setPending(null);
    setVariant(null);
    onClose();
  };

  if (!info) return null;
  const count = pending ?? info.players;
  const changing = count !== info.players;
  const options: ChipOption<number>[] = [];
  for (let n = Math.max(2, info.min); n <= Math.min(8, info.max); n++)
    options.push({ value: n, locked: n > FREE_MAX_PLAYERS && !can78 });
  const viewport =
    typeof window !== "undefined"
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 360, h: 740 };
  const variants = layoutVariants(count);
  const current = changing
    ? (variant ?? variants[0]!.id)
    : getLayout({ players: count, variantId: info.layoutId, viewport }).variantId;

  const confirm = () => {
    close();
    // The Who-won prompt (HIST-031) may open next: wait until this sheet has left history.
    afterOverlayClose(() => changePlayerCount(count, current));
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={t("board.players.title")}
      testId="players-popover"
      footer={<SnackbarDock />}
    >
      <div className="flex flex-col gap-4">
        <section aria-labelledby="players-here">
          <h3 id="players-here" className="mb-2 text-sm font-semibold text-fg-muted">
            {t("board.players.here")}
          </h3>
          <ul className="grid grid-cols-2 gap-1.5">
            {seats.map(([id, name, color, out]) => (
              <li
                key={id}
                className={cn(
                  "flex min-h-12 min-w-0 items-center gap-2 rounded-xl bg-surface-2 pl-3",
                  leaving === id && "ring-2 ring-danger",
                )}
              >
                <span
                  aria-hidden
                  className="size-3.5 shrink-0 rounded-full"
                  style={{ background: color }}
                />
                <span className={cn("min-w-0 flex-1 truncate font-medium", out && "line-through")}>
                  {name}
                </span>
                {info.canRemove && (
                  <TapButton
                    aria-label={t("board.players.remove", { name })}
                    title={t("board.players.remove", { name })}
                    data-testid={`players-remove-${id}`}
                    aria-expanded={leaving === id}
                    onTap={() => setLeaving(leaving === id ? null : id)}
                    className="flex size-12 shrink-0 items-center justify-center rounded-xl text-fg-muted focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <UserMinus aria-hidden size={19} />
                  </TapButton>
                )}
              </li>
            ))}
            {info.canAdd && (
              <li>
                <TapButton
                  data-testid="players-add"
                  onTap={add}
                  className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-dashed border-border px-3 text-left font-medium text-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <UserPlus aria-hidden size={19} className="shrink-0" />
                  <span className="min-w-0 flex-1">{t("board.players.add")}</span>
                  {info.players >= FREE_MAX_PLAYERS && !can78 && <LockBadge />}
                </TapButton>
              </li>
            )}
          </ul>
          {leaving && seats.some(([id]) => id === leaving) ? (
            <div
              className="mt-2 flex flex-col gap-2 rounded-xl bg-surface-2 p-3"
              data-testid="players-remove-ask"
            >
              <p className="text-sm">
                {t("board.players.removeAsk", {
                  name: seats.find(([id]) => id === leaving)![1],
                })}
              </p>
              <div className="flex gap-2">
                <Button className="flex-1" onTap={() => setLeaving(null)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  className="flex-1"
                  variant="danger"
                  data-testid="players-remove-ok"
                  onTap={() => remove(leaving)}
                >
                  {t("board.players.removeOk")}
                </Button>
              </div>
            </div>
          ) : (
            info.canAdd && (
              <p className="mt-1.5 text-sm text-fg-muted">{t("board.players.addHint")}</p>
            )
          )}
        </section>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-fg-muted">{t("board.players.layout")}</h3>
          <div
            className="flex flex-wrap gap-2"
            role="radiogroup"
            aria-label={t("board.players.layout")}
          >
            {variants.map((v) => {
              const selected = v.id === current;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={t(v.label as MessageKey)}
                  data-testid={`players-layout-${v.id}`}
                  onClick={() => (changing ? setVariant(v.id) : setLayoutVariant(v.id))}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-xl p-2 text-xs",
                    selected ? "bg-surface-2 ring-2 ring-accent" : "bg-surface-2/60",
                  )}
                >
                  <LayoutThumb
                    layout={getLayout({ players: count, variantId: v.id, viewport })}
                    aspect={viewport.w / viewport.h}
                  />
                  <span>{t(v.label as MessageKey)}</span>
                </button>
              );
            })}
          </div>
        </div>
        <section aria-labelledby="players-new">
          <h3 id="players-new" className="mb-2 text-sm font-semibold text-fg-muted">
            {t("board.players.newGame")}
          </h3>
          <ChipRow
            label={t("board.players.count")}
            testId="players-count"
            options={options}
            value={count}
            onChange={(n) => {
              if (n > FREE_MAX_PLAYERS && !can78 && n !== info.players)
                return openPaywall("players7to8");
              setPending(n);
              setVariant(null);
            }}
          />
        </section>
        {changing && (
          <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
            <p className="text-sm text-fg-muted">{t("board.players.resetWarning")}</p>
            {confirmStyle === "hold" ? (
              <HoldButton
                onConfirm={confirm}
                label={t("board.players.confirmHold", { count })}
                testId="players-confirm"
                className="min-h-12 rounded-xl bg-danger/15 px-4 font-semibold text-danger"
              >
                {t("board.players.confirmHold", { count })}
              </HoldButton>
            ) : (
              <Button variant="danger" data-testid="players-confirm" onClick={confirm}>
                {t("board.players.confirm", { count })}
              </Button>
            )}
          </div>
        )}
        {info.cmd && !changing && (
          <Button
            variant="secondary"
            block
            data-testid="players-cmd-mode"
            icon={<Swords size={20} />}
            onClick={() => {
              setCmdMode(true);
              close();
            }}
          >
            {t("board.cmd.quickMode")}
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/** Tiny diagram of a layout: tiles with a bar on the edge their player sits at. */
function LayoutThumb({ layout, aspect }: { layout: BoardLayout; aspect: number }) {
  const H = 64;
  const W = Math.round(H * aspect);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
      {layout.seats.map((s) => {
        const x = s.rect.x * W + 1.5;
        const y = s.rect.y * H + 1.5;
        const w = s.rect.w * W - 3;
        const h = s.rect.h * H - 3;
        const bar =
          s.rotation === 0
            ? { x, y: y + h - 3, w, h: 3 }
            : s.rotation === 180
              ? { x, y, w, h: 3 }
              : s.rotation === 90
                ? { x, y, w: 3, h }
                : { x: x + w - 3, y, w: 3, h };
        return (
          <g key={s.index}>
            <rect x={x} y={y} width={w} height={h} rx={3} className="fill-surface-3" />
            <rect {...bar} rx={1} className="fill-accent" />
          </g>
        );
      })}
      <rect
        x={layout.toolbar.rect.x * W + 1}
        y={layout.toolbar.rect.y * H + 1}
        width={Math.max(1, layout.toolbar.rect.w * W - 2)}
        height={Math.max(1, layout.toolbar.rect.h * H - 2)}
        rx={1}
        className="fill-fg-subtle/50"
      />
    </svg>
  );
}
