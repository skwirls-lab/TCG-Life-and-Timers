"use client";
/**
 * One player in Setup: colour, name and commander on a single line, so a whole Commander table
 * fits on a phone. The row being worked on opens a second line with everything else: the linked
 * profile, a partner, the commanders this player usually brings.
 */
import { Ellipsis, Link2, Plus, UserRound, X } from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";
import type { Preset } from "@/engine";
import { CommanderInput } from "@/features/profiles/CommanderInput";
import { limit } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { getProfile, saveDeck } from "@/lib/profiles/repo";
import { cn } from "@/lib/ui/cn";
import { commandersPlayed, deckOf, worthADeck } from "./regulars";
import {
  applyProfile,
  seatLink,
  unlinkSeat,
  updateSeat,
  usesCommanders,
  type SetupSeat,
  type SetupState,
} from "./setupModel";
import type { Regulars } from "./useRegulars";

/** Fields share the line; the one being typed in takes most of it. */
const cell =
  "min-h-12 min-w-0 rounded-xl bg-surface-2 px-2.5 transition-[flex-grow] duration-150 outline-accent";
const tool =
  "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent";
const plainTool = cn(tool, "bg-surface-2 text-fg hover:bg-surface-3");

/** How many of a player's commanders to suggest. */
const SUGGESTIONS = 4;

export interface SeatRowProps {
  index: number;
  seat: SetupSeat;
  preset: Preset;
  active: boolean;
  data: Regulars;
  nameRef: Ref<HTMLInputElement>;
  onActive: () => void;
  /** Enter in the name field goes to the next player. */
  onNext: () => void;
  onChange: (next: (s: SetupState) => SetupState) => void;
  /** Open the profile picker; at the seat's own profile, to change the deck. */
  onProfile: (profileId?: string) => void;
  onMore: () => void;
}

export function SeatRow({
  index: i,
  seat,
  preset,
  active,
  data,
  nameRef,
  onActive,
  onNext,
  onChange,
  onProfile,
  onMore,
}: SeatRowProps) {
  const n = i + 1;
  const commanders = usesCommanders(preset);
  const partners = commanders && preset.capabilities.includes("partners");
  const [partnerOpen, setPartnerOpen] = useState(false);
  const partner = partners && (partnerOpen || !!seat.commanders[1]?.trim());
  const link = seatLink(seat, preset);
  const owner = link.profileId ? (seat.profileName ?? seat.name) : null;

  const setCommander = (slot: number, name: string) =>
    onChange((s) => {
      const list = [...s.seats[i]!.commanders];
      while (list.length < slot) list.push("");
      list[slot] = name;
      return updateSeat(s, i, { commanders: list });
    });

  return (
    <li
      className={cn("rounded-2xl bg-surface p-1.5", active && "ring-2 ring-accent/60")}
      data-testid={`setup-seat-${i}`}
      data-active={active || undefined}
      data-profile={link.profileId}
    >
      {/* Only fields open the row: a button that moved while it was being tapped would miss. */}
      <div
        className="flex flex-wrap items-stretch gap-1.5"
        onFocus={(e) => e.target instanceof HTMLInputElement && onActive()}
      >
        <button
          type="button"
          aria-label={t("shell.setup.seat.more", { n })}
          data-testid={`setup-seat-${i}-color`}
          onClick={onMore}
          className="flex w-11 shrink-0 items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span
            className="flex size-9 items-center justify-center rounded-full text-base font-bold text-black"
            style={{ background: seat.color }}
          >
            {n}
          </span>
        </button>
        <label
          className={cn(
            cell,
            "flex flex-1 cursor-text flex-col justify-center focus-within:flex-[2.2] focus-within:outline-2",
          )}
        >
          <input
            ref={nameRef}
            type="text"
            value={seat.name}
            maxLength={24}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="next"
            aria-label={t("shell.setup.seat.name", { n })}
            placeholder={t("shell.setup.seat.placeholder", { n })}
            data-testid={`setup-seat-${i}-name`}
            onChange={(e) => onChange((s) => updateSeat(s, i, { name: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              onNext();
            }}
            className="w-full bg-transparent text-base font-medium text-fg outline-none placeholder:font-normal placeholder:text-fg-muted"
          />
          {owner && (
            <span
              className="flex items-center gap-1 text-xs leading-none text-accent"
              data-testid={`setup-seat-${i}-linked`}
            >
              <UserRound aria-hidden size={11} className="shrink-0" />
              <span className="truncate">{link.deckName ?? t("shell.setup.seat.linked")}</span>
            </span>
          )}
        </label>
        {commanders && (
          <>
            {/* PROF-010: Scryfall commander suggestions; free text offline. */}
            <CommanderInput
              inline
              value={seat.commanders[0] ?? ""}
              maxLength={60}
              label={t("shell.setup.seat.commander", { n })}
              placeholder={t("shell.setup.seat.commanderPlaceholder")}
              testId={`setup-seat-${i}-commander-0`}
              onChange={(v) => setCommander(0, v)}
              onPick={(pick) => setCommander(0, pick.name)}
              className={cn(
                cell,
                "flex-[1.25] text-base text-fg placeholder:text-fg-muted focus:flex-[2.6] focus:outline-2",
              )}
            />
            {partner && (
              <CommanderInput
                partner
                inline
                value={seat.commanders[1] ?? ""}
                maxLength={60}
                label={t("shell.setup.seat.partner", { n })}
                placeholder={t("shell.setup.seat.partnerPlaceholder")}
                testId={`setup-seat-${i}-commander-1`}
                onChange={(v) => setCommander(1, v)}
                onPick={(pick) => setCommander(1, pick.name)}
                className={cn(
                  cell,
                  "basis-full text-base text-fg placeholder:text-fg-muted focus:outline-2",
                )}
              />
            )}
          </>
        )}
        {active && (
          <div className="order-last flex basis-full flex-col gap-1.5">
            {commanders && (
              <Suggestions
                index={i}
                seat={seat}
                profileId={link.profileId}
                preset={preset}
                data={data}
                onChange={onChange}
              />
            )}
            <div className="flex flex-wrap gap-1.5">
              {owner ? (
                <>
                  <button
                    type="button"
                    aria-label={t("shell.setup.seat.unlink", { name: owner })}
                    data-testid={`setup-seat-${i}-unlink`}
                    onClick={() => onChange((s) => unlinkSeat(s, i))}
                    className={cn(tool, "bg-accent/15 text-fg")}
                  >
                    <Link2 aria-hidden size={16} className="shrink-0 text-accent" />
                    <span className="truncate">
                      {t("shell.setup.seat.profileOf", { name: owner })}
                    </span>
                    <X aria-hidden size={16} className="shrink-0" />
                  </button>
                  <button
                    type="button"
                    data-testid={`setup-seat-${i}-deck`}
                    onClick={() => onProfile(link.profileId)}
                    className={plainTool}
                  >
                    {t(link.deckId ? "shell.setup.seat.changeDeck" : "shell.setup.seat.chooseDeck")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label={t("shell.setup.seat.load", { n })}
                  data-testid={`setup-seat-${i}-load`}
                  onClick={() => onProfile()}
                  className={plainTool}
                >
                  <UserRound aria-hidden size={16} />
                  {t("shell.setup.seat.profile")}
                </button>
              )}
              {partners && !partner && (
                <button
                  type="button"
                  data-testid={`setup-seat-${i}-partner`}
                  onClick={() => setPartnerOpen(true)}
                  className={plainTool}
                >
                  <Plus aria-hidden size={16} />
                  {t("shell.setup.seat.addPartner")}
                </button>
              )}
              <button
                type="button"
                data-testid={`setup-seat-${i}-more`}
                onClick={onMore}
                className={plainTool}
              >
                <Ellipsis aria-hidden size={16} />
                {t("shell.setup.seat.moreShort")}
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** Commanders this player has brought before, and "Save as deck" for one that keeps coming back. */
function Suggestions({
  index: i,
  seat,
  profileId,
  preset,
  data,
  onChange,
}: {
  index: number;
  seat: SetupSeat;
  profileId: string | undefined;
  preset: Preset;
  data: Regulars;
  onChange: SeatRowProps["onChange"];
}) {
  const maxDecks = useEntitlements((s) => limit(s, "decksPerProfile"));
  const who = { name: seat.name, ...(profileId ? { profileId } : {}) };
  const played = seat.name.trim() ? commandersPlayed(who, preset, data.records) : [];
  const { fitting, other } = profileId
    ? data.decksFor(profileId, preset)
    : { fitting: [], other: [] };
  const current = seat.commanders.filter((c) => c.trim());
  const key = (list: readonly string[]) => list.join("|").toLocaleLowerCase();
  const offers = played.filter((p) => key(p.commanders) !== key(current)).slice(0, SUGGESTIONS);
  // Offered only when it can be done: never an upgrade prompt in the middle of sitting down.
  const canSave =
    !!profileId &&
    fitting.length + other.length < maxDecks &&
    worthADeck(current, played, [...fitting, ...other]);

  const choose = async (commanders: string[]) => {
    const deck = profileId ? deckOf(commanders, fitting) : undefined;
    const profile = deck && profileId ? await getProfile(profileId) : undefined;
    onChange((s) =>
      profile && deck
        ? applyProfile(s, i, { profile, deck }, preset)
        : updateSeat(s, i, { commanders: [...commanders] }),
    );
  };
  const save = async () => {
    const profile = await getProfile(profileId!);
    if (!profile) return;
    const deck = await saveDeck({
      profileId: profile.id,
      name: current[0]!,
      presetId: preset.id,
      commanders: current,
    });
    onChange((s) => applyProfile(s, i, { profile, deck }, preset));
    data.refresh();
  };

  if (offers.length === 0 && !canSave) return null;
  return (
    <ul
      aria-label={t("shell.setup.seat.recent")}
      className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]"
      data-testid={`setup-seat-${i}-recent`}
    >
      {canSave && (
        <Item>
          <button
            type="button"
            data-testid={`setup-seat-${i}-save-deck`}
            onClick={() => void save()}
            className={cn(tool, "whitespace-nowrap bg-accent text-accent-fg")}
          >
            {t("shell.setup.seat.saveDeck")}
          </button>
        </Item>
      )}
      {offers.map((p, k) => (
        <Item key={key(p.commanders)}>
          <button
            type="button"
            data-testid={`setup-seat-${i}-recent-${k}`}
            onClick={() => void choose(p.commanders)}
            className={cn(tool, "max-w-52 bg-transparent text-fg ring-1 ring-inset ring-border")}
          >
            <span className="truncate">{p.commanders.join(" + ")}</span>
          </button>
        </Item>
      ))}
    </ul>
  );
}

const Item = ({ children }: { children: ReactNode }) => <li className="shrink-0">{children}</li>;
