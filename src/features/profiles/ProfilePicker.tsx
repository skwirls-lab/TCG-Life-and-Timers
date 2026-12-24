"use client";
/**
 * "Load" a saved profile (+ optional deck) into a seat (PROF-002, PROF-010). Recent first, then a
 * deck choice: "No deck", the decks for this game type, every other deck under "Other decks", or
 * a new one. Whoever sits here without a profile can get one on the spot. Used by the seat menu
 * Player tab (embedded, so it doesn't stack a second modal) and by Setup's seats (as a Sheet).
 */
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button, IconButton, Sheet } from "@/components/ui";
import type { Preset, Seat } from "@/engine";
import { ArtBackground } from "@/features/art/ArtBackground";
// PAY (T7.1): free plan limits on profiles and decks (§17.2); over-limit creation opens the paywall.
import { canCreateDeck, canCreateProfile } from "@/lib/entitlements/quota";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import { seatToDeckInput, seatToProfileInput } from "@/lib/profiles/apply";
import { decksForGame, type GameDecks } from "@/lib/profiles/decks";
import {
  MAX_PROFILE_NAME,
  findProfilesByName,
  getProfile,
  listRecent,
  markUsed,
  saveDeck,
  saveProfile,
} from "@/lib/profiles/repo";
import type { Deck, PlayerProfile, ProfileSelection } from "@/lib/profiles/types";
import type { Rotation } from "@/lib/ui/rotation";

/** What the seat has on it, for "Create a profile from this seat". */
export type PickerSeat = Pick<Seat, "name" | "color" | "contrast" | "art" | "commanders">;

export interface ProfilePickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (selection: ProfileSelection) => void;
  /** The game type being played: decides which decks come first. */
  preset: Preset;
  seat: PickerSeat;
  /** Go straight to this profile's decks. */
  profileId?: string;
  rotation?: Rotation;
  /** render inline (inside an already-open sheet such as the seat menu) instead of a Sheet */
  embedded?: boolean;
}

export function ProfilePicker({
  open,
  onClose,
  rotation = 0,
  embedded,
  ...body
}: ProfilePickerProps) {
  if (!open) return null;
  if (embedded) return <PickerBody titled onClose={onClose} {...body} />;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      rotation={rotation}
      title={t("seat.picker.title")}
      testId="profile-picker-sheet"
      className="shrink-0"
    >
      <PickerBody onClose={onClose} {...body} />
    </Sheet>
  );
}

const row =
  "flex min-h-14 w-full items-center gap-3 rounded-xl bg-surface-2 px-4 text-left text-lg hover:bg-surface-3";
const field =
  "min-h-12 rounded-xl border border-border bg-bg px-3 text-lg outline-none focus:border-accent";

function PickerBody({
  onPick,
  onClose,
  preset,
  seat,
  profileId,
  titled = false,
}: Pick<ProfilePickerProps, "onPick" | "onClose" | "preset" | "seat" | "profileId"> & {
  /** It has no sheet of its own to carry the title and a way out. */
  titled?: boolean;
}) {
  const [profiles, setProfiles] = useState<PlayerProfile[] | null>(null);
  const [chosen, setChosen] = useState<PlayerProfile | null>(null);
  const [decks, setDecks] = useState<GameDecks | null>(null);
  const [adding, setAdding] = useState<"profile" | "deck" | null>(null);

  useEffect(() => {
    let live = true;
    void listRecent().then((p) => live && setProfiles(p));
    if (profileId) void getProfile(profileId).then((p) => live && p && setChosen(p));
    return () => {
      live = false;
    };
  }, [profileId]);

  useEffect(() => {
    if (!chosen) return;
    let live = true;
    void decksForGame(chosen.id, preset).then((d) => live && setDecks(d));
    return () => {
      live = false;
    };
  }, [chosen, preset]);

  const pick = async (profile: PlayerProfile, deck?: Deck) => {
    await markUsed(profile.id, deck?.id);
    onPick(deck ? { profile, deck } : { profile });
  };

  const back = () => {
    if (adding) setAdding(null);
    else if (chosen && !profileId) {
      setChosen(null);
      setDecks(null);
    } else onClose();
  };

  const commander = seat.commanders.find((c) => c.trim()) ?? "";

  /** The seat as it is becomes a profile (and its commander a deck, as in the seat menu). */
  const createProfile = async (name: string) => {
    if (!(await canCreateProfile())) return;
    const now = { ...seat, id: "", eliminated: false, name };
    const profile = await saveProfile(seatToProfileInput(now));
    const deck = seatToDeckInput(now, profile.id, preset.id);
    await pick(profile, deck ? await saveDeck(deck) : undefined);
  };
  const createDeck = async (profile: PlayerProfile, name: string) => {
    if (!(await canCreateDeck(profile.id))) return;
    const commanders = seat.commanders;
    await pick(
      profile,
      await saveDeck({ profileId: profile.id, name, presetId: preset.id, commanders }),
    );
  };

  const deckRow = (d: Deck, testId: string) => (
    <button
      key={d.id}
      type="button"
      className={row}
      data-testid={testId}
      onClick={() => chosen && void pick(chosen, d)}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{d.name}</span>
        {d.commanders.length > 0 && (
          <span className="truncate text-sm text-fg-muted">{d.commanders.join(" · ")}</span>
        )}
      </span>
    </button>
  );

  const nobody = profiles !== null && profiles.length === 0;

  return (
    <div className="flex flex-col gap-2" data-testid="profile-picker">
      {(titled || chosen || adding) && (
        <div className="flex items-center gap-2">
          <IconButton label={t("common.back")} onClick={back} data-testid="profile-picker-back">
            <ArrowLeft size={24} />
          </IconButton>
          <h3 className="flex-1 truncate text-lg font-semibold">
            {chosen
              ? t("seat.picker.chooseDeck", { name: chosen.name })
              : adding
                ? t("seat.profiles.new")
                : t("seat.picker.title")}
          </h3>
        </div>
      )}

      {!chosen && nobody && (
        <p className="text-fg-muted" data-testid="profile-picker-empty">
          {t("seat.picker.empty")}
        </p>
      )}
      {!chosen &&
        adding !== "profile" &&
        profiles?.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className={row}
            data-testid={`profile-option-${i}`}
            onClick={() => setChosen(p)}
          >
            <ArtBackground
              art={p.art}
              fallbackColor={p.color}
              className="size-8 shrink-0 rounded-full"
            />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
          </button>
        ))}
      {!chosen && !nobody && profiles !== null && adding !== "profile" && (
        <button
          type="button"
          className={row}
          data-testid="profile-option-new"
          onClick={() => setAdding("profile")}
        >
          <Plus aria-hidden size={20} />
          {t("seat.picker.newProfile")}
        </button>
      )}
      {!chosen && (nobody || adding === "profile") && (
        <NameForm
          label={t("seat.profiles.name")}
          initial={seat.name}
          submit={t("seat.picker.createProfile")}
          testId="profile-new"
          onSubmit={createProfile}
          check={async (name) =>
            (await findProfilesByName(name)).length > 0 ? t("seat.picker.nameTaken") : null
          }
        />
      )}

      {chosen && adding !== "deck" && (
        <>
          <button
            type="button"
            className={row}
            data-testid="deck-option-none"
            onClick={() => void pick(chosen)}
          >
            {t("seat.picker.noDeck")}
          </button>
          {decks?.fitting.map((d, i) => deckRow(d, `deck-option-${i}`))}
          <button
            type="button"
            className={row}
            data-testid="deck-option-new"
            onClick={() => void canCreateDeck(chosen.id).then((ok) => ok && setAdding("deck"))}
          >
            <Plus aria-hidden size={20} />
            {t("seat.picker.newDeck")}
          </button>
          {!!decks?.other.length && (
            <>
              <h4 className="mt-2 text-sm font-semibold text-fg-muted">
                {t("seat.picker.otherDecks")}
              </h4>
              {decks.other.map((d, i) => deckRow(d, `deck-other-${i}`))}
            </>
          )}
        </>
      )}

      {chosen && adding === "deck" && (
        <NameForm
          label={t("seat.profiles.deckName")}
          initial={commander}
          submit={t("seat.picker.createDeck")}
          testId="deck-new"
          onSubmit={(name) => createDeck(chosen, name)}
        />
      )}
    </div>
  );
}

function NameForm({
  label,
  initial,
  submit,
  testId,
  onSubmit,
  check,
}: {
  label: string;
  initial: string;
  submit: string;
  testId: string;
  onSubmit: (name: string) => Promise<void>; // i18n-ignore (a type)
  /** A reason not to use this name, or null. */
  check?: (name: string) => Promise<string | null>; // i18n-ignore (a type)
}) {
  const inputId = useId();
  const [name, setName] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const reason = (await check?.(name)) ?? null;
      setProblem(reason);
      if (!reason) await onSubmit(name);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor={inputId} className="text-sm text-fg-muted">
        {label}
      </label>
      <input
        id={inputId}
        data-testid={`${testId}-name`}
        className={field}
        value={name}
        maxLength={MAX_PROFILE_NAME}
        autoComplete="off"
        onChange={(e) => {
          setName(e.target.value);
          setProblem(null);
        }}
      />
      {problem && (
        <p role="alert" className="text-sm text-danger" data-testid={`${testId}-problem`}>
          {problem}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        disabled={!name.trim() || busy}
        data-testid={`${testId}-create`}
      >
        {submit}
      </Button>
    </form>
  );
}
