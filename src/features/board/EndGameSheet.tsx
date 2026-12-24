"use client";
/**
 * "End or reset" in the game menu. Ending the game (time was called, somebody left, an agreed draw)
 * asks who won and goes on to the end-of-game screen; resetting starts the same game over
 * (GAME-010, GAME-014).
 */
import { RotateCcw, Trophy } from "lucide-react";
import { Button, Sheet } from "@/components/ui";
import { aliveSeats } from "@/engine";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/table";
import { useGameStore } from "@/state/gameStore";

export function EndGameSheet({
  onClose,
  onReset,
  onEnded,
}: {
  onClose: () => void;
  /** Reset was chosen (the sheet is still open). */
  onReset: () => void;
  /** The game has ended. */
  onEnded: () => void;
}) {
  const game = useGameStore((s) => s.session?.game);
  const dispatch = useGameStore((s) => s.dispatch);
  if (!game) return null;
  const ended = game.status === "ended";
  return (
    <Sheet
      open
      onClose={onClose}
      title={t(ended ? "board.reset.button" : "board.end.title")}
      testId="reset-dialog"
    >
      {!ended && (
        <section aria-labelledby="end-who" className="mb-4">
          <h3 id="end-who" className="text-base font-semibold">
            {t("board.end.who")}
          </h3>
          <p className="mb-2 text-sm text-fg-muted">{t("board.end.body")}</p>
          <div className="grid grid-cols-2 gap-2">
            {aliveSeats(game).map((s) => (
              <Button
                key={s.id}
                size="lg"
                className="justify-start px-3"
                aria-label={t("board.end.wins", { name: s.name })}
                data-testid={`end-winner-${s.id}`}
                icon={
                  <Trophy
                    aria-hidden
                    size={20}
                    className="shrink-0"
                    style={{ color: `color-mix(in srgb, ${s.color} 75%, var(--color-fg))` }}
                  />
                }
                onTap={() => {
                  dispatch({ type: "END_GAME", winners: [s.id] });
                  onEnded();
                }}
              >
                <span className="truncate">{s.name}</span>
              </Button>
            ))}
          </div>
          <Button
            block
            variant="outline"
            className="mt-2"
            data-testid="end-draw"
            onTap={() => {
              dispatch({ type: "DRAW" });
              onEnded();
            }}
          >
            {t("board.end.draw")}
          </Button>
          <p className="mt-1 text-center text-sm text-fg-muted">{t("board.end.drawHint")}</p>
        </section>
      )}
      <section className={ended ? undefined : "border-t border-border pt-4"}>
        {!ended && <h3 className="text-base font-semibold">{t("board.reset.title")}</h3>}
        <p className="mb-3 text-sm text-fg-muted">{t("board.reset.body")}</p>
        <Button
          block
          variant="danger"
          icon={<RotateCcw aria-hidden size={20} />}
          data-testid="reset-confirm"
          onTap={onReset}
        >
          {t("board.reset.button")}
        </Button>
      </section>
    </Sheet>
  );
}
