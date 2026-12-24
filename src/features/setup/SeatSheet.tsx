"use client";
/** Everything about a seat that doesn't need to be on screen all the time. */
import { ArrowDown, ArrowUp, Link2Off, Save, UserRound, UserRoundX } from "lucide-react";
import { Button, Sheet, useSnackbar } from "@/components/ui";
import { SEAT_COLORS, type Preset } from "@/engine";
import { canCreateProfile } from "@/lib/entitlements/quota";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import "@/lib/i18n/scoped/setup";
import { seatToDeckInput, seatToProfileInput } from "@/lib/profiles/apply";
import { findProfilesByName, saveDeck, saveProfile } from "@/lib/profiles/repo";
import { cn } from "@/lib/ui/cn";
import { clearSeat } from "./regulars";
import {
  applyProfile,
  moveSeat,
  removeSeat,
  seatLink,
  unlinkSeat,
  updateSeat,
  type SetupState,
} from "./setupModel";
import type { Regulars } from "./useRegulars";

export function SeatSheet({
  seatKey,
  state,
  preset,
  data,
  onChange,
  onProfile,
  onClose,
}: {
  /** The seat keeps its sheet while it moves up and down. */
  seatKey: string;
  state: SetupState;
  preset: Preset;
  data: Regulars;
  onChange: (next: (s: SetupState) => SetupState) => void;
  onProfile: (index: number) => void;
  onClose: () => void;
}) {
  const show = useSnackbar((s) => s.show);
  const i = state.seats.findIndex((s) => s.key === seatKey);
  const seat = state.seats[i];
  if (!seat) return null;
  const n = i + 1;
  const name = seat.name.trim();
  const link = seatLink(seat, preset);
  const row = "justify-start";

  /** The seat becomes a profile, its commander a deck, exactly as from the seat menu. */
  const saveAsProfile = async () => {
    if ((await findProfilesByName(name)).length > 0) {
      show({ message: t("seat.picker.nameTaken") });
      return;
    }
    if (!(await canCreateProfile())) return;
    const now = {
      id: "",
      eliminated: false,
      name,
      color: seat.color,
      contrast: seat.contrast === true,
      commanders: seat.commanders,
      ...(seat.art ? { art: seat.art } : {}),
    };
    const profile = await saveProfile(seatToProfileInput(now));
    const deckInput = seatToDeckInput(now, profile.id, preset.id);
    const deck = deckInput ? await saveDeck(deckInput) : undefined;
    onChange((s) => applyProfile(s, i, deck ? { profile, deck } : { profile }, preset));
    data.refresh();
    onClose();
    show({ message: t("seat.player.saved", { name: profile.name }) });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={
        name ? t("shell.setup.seat.sheetNamed", { n, name }) : t("shell.setup.seat.sheet", { n })
      }
      testId="setup-seat-sheet"
    >
      <div className="flex flex-col gap-2">
        <div
          role="radiogroup"
          aria-label={t("shell.setup.seat.color", { n })}
          className="mb-2 grid grid-cols-8 justify-items-center gap-1"
        >
          {SEAT_COLORS.map((c, k) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={seat.color === c}
              aria-label={t("shell.setup.seat.colorN", { n: k + 1 })}
              data-testid={`setup-seat-palette-${k}`}
              onClick={() => onChange((s) => updateSeat(s, i, { color: c }))}
              className="flex h-12 w-full items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span
                className={cn(
                  "size-9 rounded-full",
                  seat.color === c && "ring-2 ring-fg ring-offset-2 ring-offset-surface",
                )}
                style={{ background: c }}
              />
            </button>
          ))}
        </div>
        <Button
          block
          className={row}
          icon={<UserRound aria-hidden size={20} />}
          onClick={() => onProfile(i)}
          data-testid="setup-seat-sheet-load"
        >
          {t("shell.setup.seat.useProfile")}
        </Button>
        {link.profileId ? (
          <Button
            block
            className={row}
            icon={<Link2Off aria-hidden size={20} />}
            onClick={() => onChange((s) => unlinkSeat(s, i))}
            data-testid="setup-seat-sheet-unlink"
          >
            <span className="truncate">
              {t("shell.setup.seat.unlink", { name: seat.profileName ?? name })}
            </span>
          </Button>
        ) : (
          name && (
            <Button
              block
              className={row}
              icon={<Save aria-hidden size={20} />}
              onClick={() => void saveAsProfile()}
              data-testid="setup-seat-sheet-save"
            >
              <span className="truncate">{t("shell.setup.seat.saveProfile", { name })}</span>
            </Button>
          )
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            icon={<ArrowUp aria-hidden size={20} />}
            aria-label={t("shell.setup.seat.up", { n })}
            disabled={i === 0}
            onClick={() => onChange((s) => moveSeat(s, i, -1))}
            data-testid="setup-seat-sheet-up"
          >
            {t("shell.setup.seat.upShort")}
          </Button>
          <Button
            icon={<ArrowDown aria-hidden size={20} />}
            aria-label={t("shell.setup.seat.down", { n })}
            disabled={i === state.seats.length - 1}
            onClick={() => onChange((s) => moveSeat(s, i, 1))}
            data-testid="setup-seat-sheet-down"
          >
            {t("shell.setup.seat.downShort")}
          </Button>
        </div>
        {state.seats.length > preset.minPlayers ? (
          <Button
            block
            className={row}
            icon={<UserRoundX aria-hidden size={20} className="text-danger" />}
            onClick={() => {
              onClose();
              onChange((s) => removeSeat(s, preset, i));
            }}
            data-testid="setup-seat-sheet-remove"
          >
            {t("shell.setup.seat.remove", { n })}
          </Button>
        ) : (
          name && (
            <Button
              block
              className={row}
              icon={<UserRoundX aria-hidden size={20} className="text-danger" />}
              onClick={() => {
                onClose();
                onChange((s) => clearSeat(s, preset, i));
              }}
              data-testid="setup-seat-sheet-clear"
            >
              {t("shell.setup.seat.clear", { n })}
            </Button>
          )
        )}
      </div>
    </Sheet>
  );
}
