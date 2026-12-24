"use client";
/** Setup, step 3: who plays, where they sit, and one line per player. */
import { useRef, useState } from "react";
import { useSnackbar } from "@/components/ui";
import type { Preset } from "@/engine";
import { ProfilePicker } from "@/features/profiles/ProfilePicker";
import { openPaywall } from "@/lib/entitlements/paywall";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { PlayingTonight } from "./PlayingTonight";
import { SeatRow } from "./SeatRow";
import { SeatSheet } from "./SeatSheet";
import { FREE_MAX_PLAYERS, applyProfile, type SetupState } from "./setupModel";
import { TableMap } from "./TableMap";
import type { Regulars } from "./useRegulars";

export function SeatsStep({
  state,
  preset,
  data,
  can78,
  onChange,
}: {
  state: SetupState;
  preset: Preset;
  data: Regulars;
  can78: boolean;
  onChange: (next: (s: SetupState) => SetupState) => void;
}) {
  const show = useSnackbar((s) => s.show);
  /** The row being worked on, by seat key (seats move). */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ index: number; profileId?: string } | null>(null);
  const names = useRef<(HTMLInputElement | null)[]>([]);

  const activeIndex = state.seats.findIndex((s) => s.key === activeKey);
  const goTo = (index: number) => {
    const input = names.current[index];
    if (!input) return;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
  };
  const picking = picker ? state.seats[picker.index] : undefined;

  return (
    <div className="flex flex-col gap-2">
      <PlayingTonight
        state={state}
        preset={preset}
        data={data}
        maxPlayers={can78 ? preset.maxPlayers : FREE_MAX_PLAYERS}
        onChange={onChange}
        onFull={() =>
          !can78 && state.seats.length < preset.maxPlayers
            ? openPaywall("players7to8")
            : show({ message: t("shell.setup.tonight.full") })
        }
      />
      <div className="flex items-center gap-3">
        <TableMap
          layoutId={state.layoutId}
          seats={state.seats}
          active={activeIndex >= 0 ? activeIndex : null}
          onSeat={goTo}
        />
        <p className="text-sm text-fg-muted">{t("shell.setup.map.hint")}</p>
      </div>
      <ul className="flex flex-col gap-1.5" aria-label={t("shell.setup.step.seats")}>
        {state.seats.map((seat, i) => (
          <SeatRow
            key={seat.key}
            index={i}
            seat={seat}
            preset={preset}
            active={seat.key === activeKey}
            data={data}
            nameRef={(el) => {
              names.current[i] = el;
            }}
            onActive={() => setActiveKey(seat.key)}
            onNext={() => (i + 1 < state.seats.length ? goTo(i + 1) : names.current[i]?.blur())}
            onChange={onChange}
            onProfile={(profileId) => setPicker({ index: i, ...(profileId ? { profileId } : {}) })}
            onMore={() => setSheetKey(seat.key)}
          />
        ))}
      </ul>

      {sheetKey && (
        <SeatSheet
          seatKey={sheetKey}
          state={state}
          preset={preset}
          data={data}
          onChange={onChange}
          onProfile={(index) => {
            setSheetKey(null);
            setPicker({ index });
          }}
          onClose={() => setSheetKey(null)}
        />
      )}
      {picker && picking && (
        <ProfilePicker
          open
          onClose={() => setPicker(null)}
          preset={preset}
          seat={{ ...picking, contrast: picking.contrast === true }}
          {...(picker.profileId ? { profileId: picker.profileId } : {})}
          onPick={(sel) => {
            onChange((s) => applyProfile(s, picker.index, sel, preset));
            setPicker(null);
            data.refresh();
          }}
        />
      )}
    </div>
  );
}
