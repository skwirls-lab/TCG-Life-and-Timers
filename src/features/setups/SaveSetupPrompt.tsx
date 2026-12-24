"use client";
/**
 * "Save this setup as a preset", for the end of a game: one row that opens the save sheet for the
 * game that was just played. Renders nothing when a preset already starts exactly this game, and
 * says so once it has been saved. Load it lazily on /play (PERF-003).
 */
import { BookmarkCheck, BookmarkPlus, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setups";
import { listSetups, type SavedSetup } from "@/lib/setups";
import { cn } from "@/lib/ui/cn";
import { useGameStore } from "@/state/gameStore";
import { GameSaveSetupSheet } from "./GameSaveSetupSheet";
import { draftFromGame, draftOf, draftsEqual } from "./model";

export function SaveSetupPrompt({ className }: { className?: string }) {
  const game = useGameStore((s) => s.session?.game);
  const draft = useMemo(() => (game ? draftFromGame(game) : null), [game]);
  const [setups, setSetups] = useState<SavedSetup[] | null>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listSetups()
      .catch(() => [])
      .then((list) => alive && setSetups(list));
    return () => {
      alive = false;
    };
  }, []);

  const box =
    "flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-2 px-4 py-2 text-left";
  if (saved)
    return (
      <p role="status" className={cn(box, className)} data-testid="setup-prompt-saved">
        <BookmarkCheck aria-hidden size={22} className="shrink-0 text-accent" />
        <span className="min-w-0 truncate">{t("setups.prompt.saved", { name: saved })}</span>
      </p>
    );
  if (!draft || !setups || setups.some((s) => draftsEqual(draftOf(s), draft))) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="setup-prompt"
        className={cn(
          box,
          "transition hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-accent",
          className,
        )}
      >
        <BookmarkPlus aria-hidden size={22} className="shrink-0 text-accent" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{t("setups.prompt.title")}</span>
          <span className="text-sm text-fg-muted">{t("setups.prompt.hint")}</span>
        </span>
        <ChevronRight aria-hidden size={20} className="shrink-0 text-fg-muted" />
      </button>
      {open && (
        <GameSaveSetupSheet
          onClose={() => setOpen(false)}
          onSaved={(setup) => setSaved(setup.name)}
        />
      )}
    </>
  );
}

export default SaveSetupPrompt;
