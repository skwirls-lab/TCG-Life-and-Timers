"use client";
/**
 * End-of-game screen: put a name (and a commander) on a seat, so the game counts for the right
 * person. People who played on this phone before are one tap away, and so are the commanders they
 * brought. Renaming follows the same profile rule as everywhere else (lib/profiles/link.ts).
 */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { TapButton } from "@/components/ui/TapButton";
import type { Game, Seat } from "@/engine";
import { CommanderInput } from "@/features/profiles/CommanderInput";
import { commandersPlayed, deckOf } from "@/features/setup/regulars";
import type { Regulars } from "@/features/setup/useRegulars";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import "@/lib/i18n/scoped/gameOver";
import { normalizeName } from "@/lib/db";
import { renameSeatActions } from "@/lib/profiles/link";
import { MAX_PROFILE_NAME } from "@/lib/profiles/repo";
import { useSeatProfileLink } from "@/lib/profiles/useSeatProfileLink";
import { isDefaultName } from "@/lib/records/identity";
import type { ActionInput } from "@/state/gameStore";

const chipCls =
  "flex min-h-11 max-w-full items-center gap-2 rounded-full bg-surface-3 px-3.5 text-[0.95rem] font-medium focus-visible:outline-2 focus-visible:outline-accent";
const inputCls =
  "min-h-12 w-full rounded-xl border border-border bg-bg px-3 text-lg text-fg outline-none focus:border-accent";

export function PlayerFix({
  game,
  seat,
  data,
  commander: withCommander,
  onChange,
  onDone,
}: {
  game: Game;
  seat: Seat;
  data: Regulars;
  /** The game type has commanders. */
  commander: boolean;
  onChange: (actions: ActionInput[]) => void;
  onDone: () => void;
}) {
  const nameId = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const unnamed = isDefaultName(seat.name);
  const [name, setName] = useState(unnamed ? "" : seat.name);
  const [commander, setCommander] = useState(seat.commanders[0] ?? "");
  const link = useSeatProfileLink(seat);
  const taken = new Set(
    game.seats.filter((s) => s.id !== seat.id).map((s) => normalizeName(s.name)),
  );
  const people = data.regulars
    .filter((r) => !taken.has(normalizeName(r.name)) && r.name !== seat.name)
    .slice(0, 8);
  const played = commandersPlayed(
    { name: seat.name, ...(seat.profileId ? { profileId: seat.profileId } : {}) },
    game.preset,
    data.records,
  ).slice(0, 4);

  const rename = (next: string) => {
    setName(next);
    if (next.trim()) onChange(renameSeatActions(seat, next, link));
  };
  const setCommanders = (commanders: string[]) => {
    const names = commanders.map((c) => c.trim()).filter(Boolean);
    if (names.join("|") === seat.commanders.join("|")) return;
    const actions: ActionInput[] = [
      { type: "SEAT_SET_COMMANDERS", seatId: seat.id, commanders: names },
    ];
    // The deck goes with the commander: the profile's own one for it, or none.
    if (seat.profileId !== undefined) {
      const deck = deckOf(names, data.decksFor(seat.profileId, game.preset).fitting);
      actions.push({
        type: "SEAT_SET_PROFILE",
        seatId: seat.id,
        profileId: seat.profileId,
        ...(deck ? { deckId: deck.id, deckName: deck.name } : {}),
      });
    }
    onChange(actions);
  };

  return (
    <div
      ref={box}
      className="flex flex-col gap-3 p-3 pt-1"
      data-testid={`game-over-fix-${seat.id}`}
    >
      <div>
        <label htmlFor={nameId} className="mb-1 block text-sm text-fg-muted">
          {t("gameOver.fix.name")}
        </label>
        <input
          id={nameId}
          data-testid="game-over-name"
          className={inputCls}
          value={name}
          maxLength={MAX_PROFILE_NAME}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={seat.name}
          onChange={(e) => rename(e.target.value.slice(0, MAX_PROFILE_NAME))}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        {people.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("gameOver.fix.people")}>
            {people.map((r) => (
              <li key={r.key} className="max-w-full">
                <TapButton
                  data-testid={`game-over-person-${r.key}`}
                  className={chipCls}
                  onTap={() => {
                    setName(r.name);
                    const profileId = r.profile?.id;
                    onChange([
                      { type: "SEAT_RENAME", seatId: seat.id, name: r.name },
                      {
                        type: "SEAT_SET_PROFILE",
                        seatId: seat.id,
                        ...(profileId ? { profileId } : {}),
                      },
                    ]);
                  }}
                >
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{ background: r.color }}
                  />
                  <span className="truncate">{r.name}</span>
                </TapButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      {withCommander && (
        <div>
          <CommanderInput
            label={t("gameOver.fix.commander")}
            placeholder={t("seat.commander.placeholder")}
            testId="game-over-commander"
            className={inputCls}
            value={commander}
            onChange={setCommander}
            onPick={(pick) => {
              setCommander(pick.name);
              setCommanders([pick.name, ...seat.commanders.slice(1)]);
            }}
            onBlur={() => setCommanders([commander, ...seat.commanders.slice(1)])}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          {played.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("gameOver.fix.played")}>
              {played.map((p) => (
                <li key={p.commanders.join("|")} className="max-w-full">
                  <TapButton
                    className={chipCls}
                    onTap={() => {
                      setCommander(p.commanders[0] ?? "");
                      setCommanders(p.commanders);
                    }}
                  >
                    <span className="truncate">{p.commanders.join(" + ")}</span>
                  </TapButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Button block variant="primary" onTap={onDone} data-testid="game-over-fix-done">
        {t("gameOver.fix.done")}
      </Button>
    </div>
  );
}
