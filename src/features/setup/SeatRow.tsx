"use client";
/**
 * One player in Setup: colour, name and commander on a single line, so a whole Commander table
 * fits on a phone. The row being worked on opens a second line with everything else: the linked
 * profile, a partner, the commanders this player usually brings.
 */
import { Ellipsis, Plus, UserRound, X } from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";
import type { Preset } from "@/engine";
import { CommanderInput } from "@/features/profiles/CommanderInput";
import { limit } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/setup";
import { getProfile, saveDeck } from "@/lib/profiles/repo";
import type { PlayerProfile } from "@/lib/profiles/types";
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
  "flex min-h-12 min-w-0 cursor-text flex-col justify-center rounded-xl bg-surface-2 px-2.5 outline-accent transition-[flex-grow] duration-150 focus-within:outline-2";
const text =
  "w-full bg-transparent text-base text-fg outline-none placeholder:font-normal placeholder:text-fg-muted";
const note = "truncate text-xs leading-none";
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
  /** Two commanders: a line of its own while working on it, a note under the first otherwise. */
  const with2nd = partners && !!seat.commanders[1]?.trim();
  const partnerField = partners && active && (partnerOpen || with2nd);
  const link = seatLink(seat, preset);
  const owner = link.profileId ? (seat.profileName ?? seat.name) : null;
  /** Somebody typed the name of a saved profile: one tap makes the game count for it. */
  const known = active && !owner ? data.profileNamed(seat.name) : undefined;
  const linkKnown = (profile: PlayerProfile) => {
    const deck = deckOf(seat.commanders, data.decksFor(profile.id, preset).fitting);
    onChange((s) => applyProfile(s, i, deck ? { profile, deck } : { profile }, preset));
  };

  const setCommander = (slot: 0 | 1, name: string) => {
    // Emptying the partner's field must not take it away while it is being typed in.
    if (slot === 1) setPartnerOpen(true);
    onChange((s) => {
      const list = [...s.seats[i]!.commanders];
      while (list.length < slot) list.push("");
      list[slot] = name;
      return updateSeat(s, i, { commanders: list });
    });
  };

  const recent = useSuggestions({
    index: i,
    seat,
    profileId: link.profileId,
    preset,
    data,
    onChange,
  });

  const commanderField = (slot: 0 | 1) => (
    <CommanderInput
      key={slot}
      partner={slot === 1}
      value={seat.commanders[slot] ?? ""}
      maxLength={60}
      label={t(slot ? "shell.setup.seat.partner" : "shell.setup.seat.commander", { n })}
      placeholder={t(
        slot ? "shell.setup.seat.partnerPlaceholder" : "shell.setup.seat.commanderPlaceholder",
      )}
      testId={`setup-seat-${i}-commander-${slot}`}
      onChange={(v) => setCommander(slot, v)}
      onPick={(pick) => setCommander(slot, pick.name)}
      className={text}
      field={(input) => (
        <label className={cn(cell, slot ? "basis-full" : "flex-[1.25] focus-within:flex-[2.6]")}>
          {input}
          {slot === 0 && with2nd && !active && (
            <span className={cn(note, "text-fg-muted")} data-testid={`setup-seat-${i}-with`}>
              {t("shell.setup.seat.with", { name: seat.commanders[1]!.trim() })}
            </span>
          )}
        </label>
      )}
    />
  );
  const addPartner = partners && !partnerField && (
    <button
      type="button"
      data-testid={`setup-seat-${i}-partner`}
      onClick={() => setPartnerOpen(true)}
      className={cn(plainTool, "shrink-0")}
    >
      <Plus aria-hidden size={16} />
      {t("shell.setup.seat.addPartner")}
    </button>
  );

  return (
    <li
      className={cn("rounded-2xl bg-surface p-1", active && "ring-2 ring-accent/60")}
      data-testid={`setup-seat-${i}`}
      data-active={active || undefined}
      data-profile={link.profileId}
    >
      {/* Only fields open the row: a button that moved while it was being tapped would miss. */}
      <div
        className="flex flex-wrap items-stretch gap-1"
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
        <label className={cn(cell, "flex-1 focus-within:flex-[2.2]")}>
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
            className={cn(text, "font-medium")}
          />
          {owner && (
            <span className={cn(note, "text-accent")} data-testid={`setup-seat-${i}-linked`}>
              {link.deckName ?? t("shell.setup.seat.linked")}
            </span>
          )}
        </label>
        {commanders && commanderField(0)}
        {partnerField && commanderField(1)}
        {active && (
          <div className="order-last flex w-full min-w-0 flex-col gap-1">
            {recent && (
              <div className="flex gap-1">
                {addPartner}
                {recent}
              </div>
            )}
            <div className="flex gap-1">
              {owner ? (
                <>
                  <button
                    type="button"
                    aria-label={t("shell.setup.seat.unlink", { name: owner })}
                    data-testid={`setup-seat-${i}-unlink`}
                    onClick={() => onChange((s) => unlinkSeat(s, i))}
                    className={cn(tool, "min-w-0 bg-accent/15 text-fg")}
                  >
                    <span className="truncate">
                      {t("shell.setup.seat.profileOf", { name: owner })}
                    </span>
                    <X aria-hidden size={16} className="shrink-0" />
                  </button>
                  <button
                    type="button"
                    data-testid={`setup-seat-${i}-deck`}
                    onClick={() => onProfile(link.profileId)}
                    className={cn(plainTool, "shrink-0")}
                  >
                    {t("shell.setup.seat.deck")}
                  </button>
                </>
              ) : known ? (
                <button
                  type="button"
                  data-testid={`setup-seat-${i}-known`}
                  onClick={() => linkKnown(known)}
                  className={cn(tool, "min-w-0 bg-accent/15 text-accent")}
                >
                  <UserRound aria-hidden size={16} className="shrink-0" />
                  <span className="truncate">
                    {t("shell.setup.seat.useNamed", { name: known.name })}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={t("shell.setup.seat.load", { n })}
                  data-testid={`setup-seat-${i}-load`}
                  onClick={() => onProfile()}
                  className={cn(plainTool, "shrink-0")}
                >
                  <UserRound aria-hidden size={16} />
                  {t("shell.setup.seat.profile")}
                </button>
              )}
              {!recent && addPartner}
              <button
                type="button"
                aria-label={t("shell.setup.seat.more", { n })}
                data-testid={`setup-seat-${i}-more`}
                onClick={onMore}
                className={cn(plainTool, "ml-auto shrink-0")}
              >
                <Ellipsis aria-hidden size={18} />
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Commanders this player has brought before, newest first, and "Save as deck" for one that keeps
 * coming back. Null when there is nothing to offer.
 */
function useSuggestions({
  index: i,
  seat,
  profileId,
  preset,
  data,
  onChange,
}: Pick<SeatRowProps, "index" | "seat" | "preset" | "data" | "onChange"> & {
  profileId: string | undefined;
}): ReactNode {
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
      className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-xl [scrollbar-width:none]"
      data-testid={`setup-seat-${i}-recent`}
    >
      {canSave && (
        <Item>
          <button
            type="button"
            data-testid={`setup-seat-${i}-save-deck`}
            onClick={() => void save()}
            className={cn(tool, "whitespace-nowrap bg-accent/15 text-accent")}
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
            className={cn(tool, "max-w-52 text-fg ring-1 ring-inset ring-border")}
          >
            <span className="truncate">{p.commanders.join(" + ")}</span>
          </button>
        </Item>
      ))}
    </ul>
  );
}

const Item = ({ children }: { children: ReactNode }) => <li className="shrink-0">{children}</li>;
