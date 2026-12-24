"use client";
/**
 * "Commanders played before", one tap each: in the seat panel and on the end-of-game screen. The
 * profile's deck goes with the commander.
 */
import { TapButton } from "@/components/ui/TapButton";
import type { Game, Seat } from "@/engine";
import { commandersPlayed, deckOf } from "@/features/setup/regulars";
import type { Regulars } from "@/features/setup/useRegulars";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import type { ActionInput } from "@/state/gameStore";

const MAX_OFFERS = 4;
const key = (names: readonly string[]) => names.join("|").toLocaleLowerCase();

/** Puts these commanders on a seat, with the profile's own deck for them (or none). */
export function commanderActions(
  game: Game,
  seat: Seat,
  commanders: readonly string[],
  data: Pick<Regulars, "decksFor">,
): ActionInput[] {
  const names = commanders.map((c) => c.trim()).filter(Boolean);
  if (names.join("|") === seat.commanders.join("|")) return [];
  const actions: ActionInput[] = [
    { type: "SEAT_SET_COMMANDERS", seatId: seat.id, commanders: names },
  ];
  if (seat.profileId !== undefined) {
    const deck = deckOf(names, data.decksFor(seat.profileId, game.preset).fitting);
    actions.push({
      type: "SEAT_SET_PROFILE",
      seatId: seat.id,
      profileId: seat.profileId,
      ...(deck ? { deckId: deck.id, deckName: deck.name } : {}),
    });
  }
  return actions;
}

export function PlayedCommanders({
  game,
  seat,
  data,
  testId,
  onPick,
}: {
  game: Game;
  seat: Seat;
  data: Regulars;
  testId: string;
  onPick: (commanders: string[]) => void;
}) {
  const offers = commandersPlayed(
    { name: seat.name, ...(seat.profileId ? { profileId: seat.profileId } : {}) },
    game.preset,
    data.records,
  )
    .filter((p) => key(p.commanders) !== key(seat.commanders))
    .filter((p) => p.commanders.length === 1 || game.options.partnersAllowed)
    .slice(0, MAX_OFFERS);
  if (offers.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("seat.commander.played")}>
      {offers.map((p, i) => (
        <li key={key(p.commanders)} className="max-w-full">
          <TapButton
            data-testid={`${testId}-${i}`}
            className="flex min-h-11 max-w-full items-center rounded-full bg-surface-3 px-3.5 text-[0.95rem] font-medium focus-visible:outline-2 focus-visible:outline-accent"
            onTap={() => onPick(p.commanders)}
          >
            <span className="truncate">{p.commanders.join(" + ")}</span>
          </TapButton>
        </li>
      ))}
    </ul>
  );
}
