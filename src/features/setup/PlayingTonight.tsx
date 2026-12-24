"use client";
/**
 * "Who's playing tonight?": the faces of this table's regulars. A tap sits someone down in the
 * next seat with the deck they played last; another tap lets them go. Shown once there is anyone
 * to show.
 */
import { UserRoundPlus } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { Preset } from "@/engine";
import { ArtBackground } from "@/features/art/ArtBackground";
import { seatInitials } from "@/features/setups/initials";
import { isImageArt } from "@/lib/art/resolve";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { cn } from "@/lib/ui/cn";
import {
  clearSeat,
  dropEmptySeats,
  hasRoom,
  seatGuest,
  seatOf,
  seatRegular,
  seatedCount,
  usualDeck,
  type Regular,
} from "./regulars";
import type { SetupState } from "./setupModel";
import type { Regulars } from "./useRegulars";

interface Props {
  state: SetupState;
  preset: Preset;
  data: Regulars;
  /** How many may play (free: 6). */
  maxPlayers: number;
  onChange: (next: (s: SetupState) => SetupState) => void;
  /** Everybody has a seat already. */
  onFull: () => void;
}

export function PlayingTonight({ state, preset, data, maxPlayers, onChange, onFull }: Props) {
  const headingId = useId();
  if (data.regulars.length === 0) return null;
  const max = Math.min(maxPlayers, preset.maxPlayers);
  const seated = seatedCount(state);
  const spare = seated >= Math.max(2, preset.minPlayers) && seated < state.seats.length;

  const tap = (r: Regular) => {
    const at = seatOf(state, r);
    if (at >= 0) return onChange((s) => clearSeat(s, preset, seatOf(s, r)));
    if (!hasRoom(state, max)) return onFull();
    const { fitting } = r.profile ? data.decksFor(r.profile.id, preset) : { fitting: [] };
    const who = { name: r.name, ...(r.profile ? { profileId: r.profile.id } : {}) };
    const usual = usualDeck(who, preset, data.records, fitting);
    onChange((s) => seatRegular(s, preset, r, usual, max));
  };

  return (
    <section aria-labelledby={headingId} data-testid="setup-tonight">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 id={headingId} className="text-base font-semibold">
          {t("shell.setup.tonight.title")}
        </h3>
        {spare && (
          <button
            type="button"
            data-testid="setup-tonight-only"
            onClick={() => onChange((s) => dropEmptySeats(s, preset))}
            className="-my-2 min-h-11 rounded-lg px-2 text-sm font-medium text-accent focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t("shell.setup.tonight.only", { n: seated })}
          </button>
        )}
      </div>
      <ul className="-mx-4 flex gap-0.5 overflow-x-auto px-3 pt-1.5 [scrollbar-width:none]">
        {data.regulars.map((r, i) => {
          const at = seatOf(state, r);
          return (
            <li key={r.key}>
              <Face
                name={r.name}
                seat={at >= 0 ? at + 1 : null}
                testId={`setup-face-${i}`}
                onClick={() => tap(r)}
              >
                {r.art ? (
                  <ArtBackground art={r.art} fallbackColor={r.color} className="size-full">
                    {!isImageArt(r.art) && (
                      <span className="flex size-full items-center justify-center text-base font-bold text-white [text-shadow:0_1px_3px_rgb(0_0_0/.9)]">
                        {seatInitials(r.name, i)}
                      </span>
                    )}
                  </ArtBackground>
                ) : (
                  <span
                    className="flex size-full items-center justify-center text-base font-bold text-black"
                    style={{ background: r.color }}
                  >
                    {seatInitials(r.name, i)}
                  </span>
                )}
              </Face>
            </li>
          );
        })}
        <li>
          <Face
            name={t("shell.setup.tonight.guest")}
            seat={null}
            testId="setup-face-guest"
            onClick={() =>
              hasRoom(state, max)
                ? onChange((s) => seatGuest(s, preset, t("shell.setup.tonight.guest"), max))
                : onFull()
            }
            adds
          >
            <span className="flex size-full items-center justify-center bg-surface-2 text-fg-muted">
              <UserRoundPlus size={22} />
            </span>
          </Face>
        </li>
      </ul>
    </section>
  );
}

function Face({
  name,
  seat,
  adds = false,
  testId,
  onClick,
  children,
}: {
  name: string;
  /** Their seat number, or null when they aren't playing. */
  seat: number | null;
  /** Always adds somebody (the guest button), so it has no on/off state. */
  adds?: boolean;
  testId: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={adds ? undefined : seat !== null}
      aria-label={adds ? t("shell.setup.tonight.addGuest") : undefined}
      data-testid={testId}
      onClick={onClick}
      className="flex w-[3.75rem] select-none flex-col items-center gap-1 rounded-xl pb-0.5 transition active:scale-95 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span aria-hidden className="relative size-12">
        <span
          className={cn(
            "block size-full overflow-hidden rounded-full",
            seat !== null ? "ring-2 ring-accent ring-offset-2 ring-offset-bg" : "opacity-90",
          )}
        >
          {children}
        </span>
        {seat !== null && (
          <span className="absolute -right-1.5 -top-1 flex size-5 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
            {seat}
          </span>
        )}
      </span>
      <span
        className={cn(
          "w-full truncate text-center text-xs",
          seat !== null ? "font-semibold text-fg" : "text-fg-muted",
        )}
      >
        {name}
      </span>
    </button>
  );
}
