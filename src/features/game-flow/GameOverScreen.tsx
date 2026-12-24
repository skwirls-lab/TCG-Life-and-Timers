"use client";
/**
 * The end of a game (GAME-014): who won, corrected with a tap; a name or commander nobody typed
 * in, so the game counts for the right people; then Rematch, or Undo when it wasn't over at all.
 *
 * It appears a moment after the last point: somebody may still be tapping the board, and that tap
 * must not land on a button here.
 */
import { Pencil, RotateCcw, Scale, Trophy, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { TapButton } from "@/components/ui/TapButton";
import {
  counterValue,
  isDraw,
  primaryCounter,
  undoStep,
  type Game,
  type GameSession,
  type Seat,
} from "@/engine";
import { requestReset } from "@/features/history-past/whoWon";
import { formatClock } from "@/features/launcher/summary";
import { useRegulars } from "@/features/setup/useRegulars";
import { SaveSetupPrompt } from "@/features/setups/SaveSetupPrompt";
import { t, tp } from "@/lib/i18n";
import "@/lib/i18n/scoped/gameOver";
import { usesCommanders } from "@/lib/presets/family";
import { isDefaultName } from "@/lib/records/identity";
import { cn } from "@/lib/ui/cn";
import { useDispatch, useGameStore, type ActionInput } from "@/state/gameStore";
import { gameOverStats } from "./flow";
import { useFlowUi } from "./flowUi";
import { PlayerFix } from "./PlayerFix";
import { ResultShare } from "./ResultShare";

/** Long enough that a finger already on its way has landed. */
const CSS = `
@keyframes game-over-in { 0% { opacity: 0; visibility: hidden; } 100% { opacity: 1; visibility: visible; } }
.game-over { animation: game-over-in .25s ease-out .45s both; }
`;

/** Winners first, then those still in, then the others by how long they lasted. */
function standings(game: Game): Seat[] {
  const winners = new Set(game.result?.winners ?? []);
  const out = new Map(game.eliminations.map((e, i) => [e.seatId, i]));
  const rank = (s: Seat) => (winners.has(s.id) ? 0 : s.eliminated ? 2 : 1);
  return [...game.seats].sort(
    (a, b) => rank(a) - rank(b) || (out.get(b.id) ?? 0) - (out.get(a.id) ?? 0),
  );
}

/** What ended the game: the first ending since anybody last came back, whatever was corrected since. */
function endOf({ game }: GameSession): string | undefined {
  let id: string | undefined;
  for (let i = game.log.length - 1; i >= 0 && game.log[i]!.kind !== "revive"; i--)
    if (game.log[i]!.kind === "gameEnd") id = game.log[i]!.id;
  return id;
}

function trapFocus(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return;
  // A sheet opened from here (save, share) looks after itself.
  const inner = (e.target as HTMLElement).closest('[aria-modal="true"]');
  if (inner !== e.currentTarget) return;
  const items = [
    ...e.currentTarget.querySelectorAll<HTMLElement>(
      "button:not([disabled]):not([tabindex='-1']), input:not([disabled]), a[href]",
    ),
  ].filter((el) => el.offsetParent !== null);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  const at = document.activeElement;
  if (e.shiftKey ? at === first || at === e.currentTarget : at === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

export function GameOverScreen({ game }: { game: Game }) {
  const key = `${game.id}:${game.endedAt ?? 0}`;
  const closed = useFlowUi((s) => s.closedGameOver.includes(key));
  if (game.status !== "ended" || closed) return null;
  return <Result game={game} onClose={() => useFlowUi.getState().closeGameOver(key)} />;
}

function Result({ game, onClose }: { game: Game; onClose: () => void }) {
  const router = useRouter();
  const dispatch = useDispatch();
  const regulars = useRegulars();
  const panel = useRef<HTMLDivElement>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const stats = gameOverStats(game);
  const draw = isDraw(game);
  const commanders = usesCommanders(game.preset);
  const endId = useGameStore((s) => (s.session ? endOf(s.session) : undefined));
  const canUndo = useGameStore((s) => (s.session ? s.session.past.length > 0 : false));

  // The keyboard comes here once the screen shows (below), and goes back to the board afterwards.
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);

  /** Changes to who played: the saved game follows (history, win rates). */
  const change = (actions: ActionInput[]) => {
    if (actions.length === 0) return;
    const current = () => useGameStore.getState().session?.game;
    const before = current();
    for (const a of actions) dispatch(a);
    const now = current();
    if (before && now) void import("@/state/recordKeeper").then((m) => m.resaveEnded(before, now));
  };
  const undo = () => {
    const s = useGameStore.getState().session;
    if (!s) return;
    if (!endId || undoStep(s)?.event?.id === endId) dispatch({ type: "UNDO" });
    else dispatch({ type: "UNDO_TO", eventId: endId });
  };

  const title = stats.winners.length
    ? t("gameOver.winner", { names: stats.winners.join(" & ") })
    : t(draw ? "gameOver.draw" : "gameOver.noWinner");
  const primary = primaryCounter(game.preset);
  const cause = new Map(stats.eliminated.map((e) => [e.seatId, e.cause]));
  const winners = game.result?.winners ?? [];

  return (
    <div
      className="game-over fixed inset-0 z-[55] flex items-center justify-center bg-black/80"
      style={{
        padding:
          "max(0.5rem, env(safe-area-inset-top)) max(0.5rem, env(safe-area-inset-right)) max(0.5rem, env(safe-area-inset-bottom)) max(0.5rem, env(safe-area-inset-left))",
      }}
      data-testid="game-over"
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) panel.current?.focus({ preventScroll: true });
      }}
    >
      <style>{CSS}</style>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-over-title"
        tabIndex={-1}
        onKeyDown={trapFocus}
        className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[2rem] bg-surface text-fg shadow-2xl outline-none landscape:max-w-2xl"
      >
        <header className="flex shrink-0 items-center gap-3 px-5 pb-2 pt-4">
          {draw ? (
            <Scale aria-hidden className="shrink-0 text-fg-muted" size={34} />
          ) : (
            <Trophy aria-hidden className="shrink-0 text-warning" size={34} />
          )}
          <div className="min-w-0 flex-1">
            <h2
              id="game-over-title"
              className="line-clamp-2 text-2xl font-bold leading-tight"
              data-testid="game-over-winner"
            >
              {title}
            </h2>
            <p className="text-sm text-fg-muted" data-testid="game-over-facts">
              {tp("gameOver.facts", stats.turns, { time: formatClock(stats.durationMs) })}
            </p>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
          <p className="px-2 pb-1.5 text-sm text-fg-muted">{t("gameOver.hint")}</p>
          <ul
            className="grid gap-1.5 landscape:grid-cols-2"
            aria-label={t("gameOver.players")}
            data-testid="game-over-players"
          >
            {standings(game).map((s) => {
              const won = winners.includes(s.id);
              const open = fixing === s.id;
              const why = cause.get(s.id);
              const unnamed = isDefaultName(s.name);
              const cmd = s.commanders.filter(Boolean).join(" + ");
              return (
                <li
                  key={s.id}
                  className={cn(
                    "overflow-hidden rounded-2xl bg-surface-2",
                    won && "ring-2 ring-inset ring-warning",
                    open && "landscape:col-span-2",
                  )}
                  data-winner={won || undefined}
                >
                  <div className="flex items-stretch">
                    <TapButton
                      aria-pressed={won}
                      data-testid={`game-over-player-${s.id}`}
                      onTap={() => {
                        if (!won) dispatch({ type: "END_GAME", winners: [s.id] });
                      }}
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                    >
                      <span
                        aria-hidden
                        className="flex size-8 shrink-0 items-center justify-center rounded-full"
                        style={{ background: s.color }}
                      >
                        {won && <Trophy size={18} className="text-black" strokeWidth={2.5} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-semibold leading-tight">
                          {s.name}
                        </span>
                        <span className="block truncate text-sm leading-tight text-fg-muted">
                          {why
                            ? t("gameOver.out", { cause: why })
                            : t("gameOver.final", {
                                counter: primary.name,
                                value: counterValue(game, primary.id, s.id),
                              })}
                          {cmd && ` · ${cmd}`}
                        </span>
                        {won && <span className="sr-only">{t("gameOver.isWinner")}</span>}
                      </span>
                    </TapButton>
                    <TapButton
                      aria-expanded={open}
                      data-testid={`game-over-edit-${s.id}`}
                      onTap={() => setFixing(open ? null : s.id)}
                      className="flex min-w-12 shrink-0 items-center justify-center gap-1.5 px-3 text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                    >
                      {/* What is missing says so; otherwise a pencil is enough. */}
                      {unnamed ? (
                        t("gameOver.addName")
                      ) : commanders && !cmd ? (
                        t("gameOver.addCommander")
                      ) : (
                        <>
                          <Pencil aria-hidden size={18} className="text-fg-muted" />
                          <span className="sr-only">{t("gameOver.edit")}</span>
                        </>
                      )}
                      <span className="sr-only">{s.name}</span>
                    </TapButton>
                  </div>
                  {open && (
                    <PlayerFix
                      game={game}
                      seat={s}
                      data={regulars}
                      commander={commanders}
                      onChange={change}
                      onDone={() => setFixing(null)}
                    />
                  )}
                </li>
              );
            })}
            <li>
              <TapButton
                aria-pressed={draw}
                data-testid="game-over-draw"
                onTap={() => {
                  if (!draw) dispatch({ type: "DRAW" });
                }}
                className={cn(
                  "flex min-h-12 w-full items-center gap-3 rounded-2xl bg-surface-2 px-3 text-left text-lg font-semibold focus-visible:outline-2 focus-visible:outline-accent",
                  draw && "ring-2 ring-inset ring-warning",
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center">
                  <Scale aria-hidden size={20} className="text-fg-muted" />
                </span>
                {t("gameOver.drawPick")}
              </TapButton>
            </li>
          </ul>
          <div className="mt-2 flex flex-col gap-1.5">
            <ResultShare game={game} />
            <SaveSetupPrompt />
          </div>
        </div>

        {/* Typing a name needs the height (and there is nothing to decide meanwhile). */}
        <footer
          className={cn(
            "flex shrink-0 flex-col gap-2 border-t border-border p-3 landscape:flex-row",
            fixing && "hidden",
          )}
        >
          <Button
            variant="primary"
            size="lg"
            className="font-bold landscape:flex-1"
            icon={<RotateCcw aria-hidden />}
            onTap={() =>
              // HIST-031 (an ended game was already recorded, so this normally just proceeds)
              void requestReset({ game, proceed: () => dispatch({ type: "RESET_GAME" }) })
            }
            data-testid="game-over-rematch"
          >
            {t("gameOver.rematch")}
          </Button>
          <div className="flex gap-2 landscape:flex-[1.6] landscape:items-center">
            {canUndo && (
              <Button
                className={smallCls}
                icon={<Undo2 aria-hidden size={18} />}
                onTap={undo}
                data-testid="game-over-undo"
              >
                {t("gameOver.undo")}
              </Button>
            )}
            <Button className={smallCls} onTap={onClose} data-testid="game-over-close">
              {t("gameOver.viewBoard")}
            </Button>
            <Button
              className={smallCls}
              onTap={() => router.push("/setup?last=1")}
              data-testid="game-over-new"
            >
              {t("gameOver.newSetup")}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}

const smallCls = "min-w-0 flex-1 gap-1.5 whitespace-nowrap px-2 text-[0.92rem]";
