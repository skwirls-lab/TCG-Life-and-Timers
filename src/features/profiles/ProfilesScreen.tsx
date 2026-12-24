"use client";
/**
 * /profiles: local player profiles and their decks (PROF-001, PROF-010). List → profile → deck are
 * steps of one page (Back goes one up). Each editor has one Save button that is always in view and
 * says "Saved" once it is; leaving with changes asks first, and opening a deck saves the profile.
 */
import { Check, ChevronRight, Plus } from "lucide-react";
import { liveQuery } from "dexie";
import { useEffect, useId, useState } from "react";
import {
  Button,
  HoldButton,
  IconButton,
  ListRow,
  PageShell,
  SectionHeader,
  Toggle,
  useSnackbar,
} from "@/components/ui";
import type { ArtRef, Preset } from "@/engine";
import { PALETTE } from "@/features/backgrounds/gradients";
import { useAllPresets } from "@/features/setup/PresetList";
import { deckArtForCommander } from "@/lib/art/commanderArt";
import { cacheRemoteArt } from "@/lib/art/repo";
// PAY (T7.1): free plan limits on profiles and decks (§17.2); over-limit creation opens the paywall.
import { canCreateDeck, canCreateProfile } from "@/lib/entitlements/quota";
import { t, tp } from "@/lib/i18n";
import "@/lib/i18n/scoped/seat";
import "@/lib/i18n/scoped/setups";
import "@/lib/i18n/scoped/profiles";
import { useBackLevels } from "@/lib/nav/backLevels";
import { useLeaveGuard } from "@/lib/nav/leaveGuard";
import { usesCommanders } from "@/lib/presets/family";
import {
  deleteDeck,
  deleteProfile,
  getDeck,
  getProfile,
  listDecks,
  listProfiles,
  MAX_PROFILE_NAME,
  restoreDeck,
  saveDeck,
  saveProfile,
} from "@/lib/profiles/repo";
import type { Deck, PlayerProfile } from "@/lib/profiles/types";
import { cn } from "@/lib/ui/cn";
import { ArtThumb, BackgroundField } from "./BackgroundField";
import { CommanderInput, type CommanderPick } from "./CommanderInput";

type View =
  | { mode: "list" }
  | { mode: "profile"; id?: string }
  | { mode: "deck"; profileId: string; id?: string };

const DEPTH = { list: 0, profile: 1, deck: 2 } as const;

const inputCls =
  "min-h-12 w-full rounded-xl border border-border bg-bg px-3 text-lg text-fg outline-none focus:border-accent";

export function ProfilesScreen() {
  const [view, setView] = useState<View>({ mode: "list" });
  useBackLevels("profiles", DEPTH[view.mode], () =>
    setView((v) => (v.mode === "deck" ? { mode: "profile", id: v.profileId } : { mode: "list" })),
  );
  if (view.mode === "profile")
    return (
      <ProfileEditor
        key={view.id ?? "new"}
        id={view.id}
        onSaved={(id) => setView({ mode: "profile", id })}
        onDeleted={() => setView({ mode: "list" })}
        onOpenDeck={(profileId, id) => setView({ mode: "deck", profileId, id })}
      />
    );
  if (view.mode === "deck")
    return (
      <DeckEditor
        key={view.id ?? "new"}
        profileId={view.profileId}
        id={view.id}
        onDone={() => setView({ mode: "profile", id: view.profileId })}
      />
    );
  const create = () => void canCreateProfile().then((ok) => ok && setView({ mode: "profile" }));
  return (
    <PageShell
      title={t("seat.profiles.title")}
      testId="profiles-page"
      actions={
        <IconButton label={t("seat.profiles.new")} data-testid="profile-new" onClick={create}>
          <Plus size={28} />
        </IconButton>
      }
    >
      <ProfileList onOpen={(id) => setView({ mode: "profile", id })} onNew={create} />
    </PageShell>
  );
}

/** The one button at the bottom of an editor: Save while there is something to save, else "Saved". */
function SaveButton({
  saved,
  label,
  testId,
  onSave,
}: {
  saved: boolean;
  label: string;
  testId: string;
  onSave: () => void;
}) {
  return (
    <>
      <Button
        size="lg"
        block
        variant={saved ? "secondary" : "primary"}
        disabled={saved}
        icon={saved ? <Check aria-hidden size={22} /> : undefined}
        data-testid={testId}
        onClick={onSave}
        className="disabled:opacity-100"
      >
        {saved ? t("profiles.saved") : label}
      </Button>
      <span role="status" className="sr-only">
        {saved ? t("profiles.saved") : ""}
      </span>
    </>
  );
}

function ProfileList({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const [rows, setRows] = useState<{ profile: PlayerProfile; decks: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const profiles = await listProfiles();
      const out = await Promise.all(
        profiles.map(async (profile) => ({
          profile,
          decks: (await listDecks(profile.id)).length,
        })),
      );
      if (live) setRows(out);
    })();
    return () => {
      live = false;
    };
  }, []);
  if (rows === null) return null;
  if (rows.length === 0)
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-fg-muted" data-testid="profiles-empty">
          {t("seat.profiles.empty")}
        </p>
        <Button variant="primary" onClick={onNew} data-testid="profiles-empty-new">
          {t("seat.profiles.new")}
        </Button>
      </div>
    );
  return (
    <div className="mt-2 flex flex-col">
      {rows.map(({ profile, decks }, i) => (
        <ListRow
          key={profile.id}
          testId={`profile-row-${i}`}
          onClick={() => onOpen(profile.id)}
          icon={
            profile.art ? (
              <ArtThumb
                art={profile.art}
                fallbackColor={profile.color}
                testId={`profile-row-${i}-art`}
              />
            ) : (
              <span
                aria-hidden
                className="size-6 rounded-full"
                style={{ background: profile.color }}
              />
            )
          }
          title={profile.name}
          subtitle={tp("seat.profiles.deckCount", decks)}
          control={<ChevronRight aria-hidden className="text-fg-muted" />}
        />
      ))}
    </div>
  );
}

interface ProfileFields {
  name: string;
  color: string;
  contrast: boolean;
  art?: ArtRef;
}

const NEW_PROFILE: ProfileFields = { name: "", color: PALETTE[0]!, contrast: false };

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

function ProfileEditor({
  id,
  onSaved,
  onDeleted,
  onOpenDeck,
}: {
  id?: string;
  onSaved: (id: string) => void;
  onDeleted: () => void;
  onOpenDeck: (profileId: string, deckId?: string) => void;
}) {
  const nameId = useId();
  const { presets } = useAllPresets();
  /** The stored profile (undefined while loading, or for a new one). */
  const [stored, setStored] = useState<PlayerProfile | undefined>(undefined);
  const [savedFields, setSavedFields] = useState<ProfileFields>(NEW_PROFILE);
  const [fields, setFields] = useState<ProfileFields>(NEW_PROFILE);
  const [decks, setDecks] = useState<Deck[] | null>(null);
  const [error, setError] = useState(false);
  const { name, color, contrast, art } = fields;
  const set = (patch: Partial<ProfileFields>) => {
    // A field that is gone (no background) isn't there at all, so "unchanged" can be compared.
    const next = { ...fields, ...patch };
    if (next.art === undefined) delete next.art;
    setFields(next);
    setError(false);
  };

  useEffect(() => {
    if (!id) return;
    let live = true;
    void getProfile(id).then((p) => {
      if (!live || !p) return;
      const loaded: ProfileFields = {
        name: p.name,
        color: p.color,
        contrast: p.contrast,
        ...(p.art ? { art: p.art } : {}),
      };
      setStored(p);
      setSavedFields(loaded);
      setFields(loaded);
    });
    // Live: an undone delete brings the deck back while the profile is open.
    const sub = liveQuery(() => listDecks(id)).subscribe({
      next: (list) => live && setDecks(list),
      error: () => live && setDecks([]),
    });
    return () => {
      live = false;
      sub.unsubscribe();
    };
  }, [id]);

  const dirty = !same(fields, savedFields);

  const persist = async (): Promise<PlayerProfile | null> => {
    if (!name.trim()) {
      setError(true);
      return null;
    }
    if (!id && !(await canCreateProfile())) return null;
    const { art: _old, ...rest } = stored ?? ({} as Partial<PlayerProfile>);
    const p = await saveProfile({
      ...rest,
      ...(id ? { id } : {}),
      name,
      color,
      contrast,
      ...(art ? { art } : {}),
    });
    const now = { ...fields, name: p.name };
    setStored(p);
    setFields(now);
    setSavedFields(now);
    return p;
  };
  const save = () => void persist().then((p) => p && !id && onSaved(p.id));
  useLeaveGuard(dirty, {
    ...(name.trim() ? { onSave: async () => (await persist()) !== null } : {}),
  });

  /** Decks belong to the profile: what was typed here is kept before one opens. */
  const openDeck = async (deckId?: string) => {
    if (!id || (dirty && !(await persist()))) return;
    if (!deckId && !(await canCreateDeck(id))) return;
    onOpenDeck(id, deckId);
  };

  return (
    <PageShell
      title={savedFields.name || t("seat.profiles.new")}
      testId="profiles-page"
      footer={
        <SaveButton
          saved={!dirty && !!id}
          label={t(id ? "common.save" : "seat.profiles.save")}
          testId="profile-save"
          onSave={save}
        />
      }
    >
      <div className="flex flex-col gap-3 pt-4" data-testid="profile-editor">
        <label htmlFor={nameId} className="text-sm text-fg-muted">
          {t("seat.profiles.name")}
        </label>
        <input
          id={nameId}
          data-testid="profile-name-input"
          className={inputCls}
          value={name}
          maxLength={MAX_PROFILE_NAME}
          autoComplete="off"
          autoCapitalize="words"
          aria-invalid={error}
          onChange={(e) => set({ name: e.target.value })}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {t("seat.profiles.nameRequired")}
          </p>
        )}
        <span className="text-sm text-fg-muted">{t("seat.profiles.color")}</span>
        <div
          className="grid grid-cols-8 justify-items-center"
          role="radiogroup"
          aria-label={t("seat.profiles.color")}
        >
          {PALETTE.map((c, i) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={t("seat.profiles.colorN", { n: i + 1 })}
              data-testid={`profile-color-${i}`}
              className="flex h-12 w-full items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-accent"
              onClick={() => set({ color: c })}
            >
              <span
                className={cn(
                  "size-9 rounded-full",
                  color === c && "ring-2 ring-fg ring-offset-2 ring-offset-bg",
                )}
                style={{ background: c }}
              />
            </button>
          ))}
        </div>

        {id && decks && (
          <div className="flex flex-col">
            <SectionHeader title={t("seat.profiles.decks")} />
            {decks.length === 0 && (
              <p className="pb-2 text-fg-muted">{t("seat.profiles.noDecks")}</p>
            )}
            {decks.map((d, i) => (
              <ListRow
                key={d.id}
                testId={`deck-row-${i}`}
                onClick={() => void openDeck(d.id)}
                {...(d.art
                  ? {
                      icon: (
                        <ArtThumb art={d.art} fallbackColor={color} testId={`deck-row-${i}-art`} />
                      ),
                    }
                  : {})}
                title={d.name}
                subtitle={[
                  presets.find((p) => p.id === d.presetId)?.name,
                  d.commanders.filter((c) => c !== d.name).join(" · "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                control={<ChevronRight aria-hidden className="text-fg-muted" />}
              />
            ))}
            <Button
              icon={<Plus aria-hidden size={20} />}
              data-testid="deck-new"
              onClick={() => void openDeck()}
            >
              {t("seat.profiles.addDeck")}
            </Button>
          </div>
        )}

        <BackgroundField
          art={art}
          onChange={(next) => set({ art: next })}
          fallbackColor={color}
          help={t("profiles.bg.profileHelp")}
          testId="profile-bg"
        />
        <ListRow
          title={t("seat.player.contrast")}
          subtitle={t("seat.player.contrastHelp")}
          control={
            <Toggle
              checked={contrast}
              onChange={(on) => set({ contrast: on })}
              label={t("seat.player.contrast")}
              testId="profile-contrast"
            />
          }
        />
        {id && (
          <HoldButton
            label={t("seat.profiles.delete")}
            testId="profile-delete"
            className="mt-4 min-h-12 rounded-xl border border-danger/40 px-4 text-danger-text"
            onConfirm={() => void deleteProfile(id).then(onDeleted)}
          >
            {t("seat.profiles.delete")}
          </HoldButton>
        )}
      </div>
    </PageShell>
  );
}

interface DeckFields {
  name: string;
  /** "" = any game */
  presetId: string;
  first: string;
  second: string;
  partner: boolean;
  art?: ArtRef;
}

const NEW_DECK: DeckFields = { name: "", presetId: "", first: "", second: "", partner: false };

/** Commander names apply to game types with commanders, and to a deck for any game. */
const deckHasCommanders = (preset: Preset | undefined) => !preset || usesCommanders(preset);

function DeckEditor({
  profileId,
  id,
  onDone,
}: {
  profileId: string;
  id?: string;
  onDone: () => void;
}) {
  const nameId = useId();
  const presetId = useId();
  const { presets, loaded: presetsLoaded } = useAllPresets();
  const show = useSnackbar((s) => s.show);
  const [stored, setStored] = useState<Deck | undefined>(undefined);
  const [savedFields, setSavedFields] = useState<DeckFields>(NEW_DECK);
  const [fields, setFields] = useState<DeckFields>(NEW_DECK);
  /** the art was filled in from a commander pick in this edit (a later pick may replace it) */
  const [artAuto, setArtAuto] = useState(false);
  const [owner, setOwner] = useState<PlayerProfile | undefined>(undefined);
  const [error, setError] = useState(false);
  const { name, first, second, partner, art } = fields;
  const set = (patch: Partial<DeckFields>) => {
    const next = { ...fields, ...patch };
    if (next.art === undefined) delete next.art;
    setFields(next);
    setError(false);
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      const [p, d] = await Promise.all([getProfile(profileId), id ? getDeck(id) : undefined]);
      if (!live) return;
      setOwner(p);
      if (!d) return;
      const now: DeckFields = {
        name: d.name,
        presetId: d.presetId ?? "",
        first: d.commanders[0] ?? "",
        second: d.commanders[1] ?? "",
        partner: d.commanders.length >= 2,
        ...(d.art ? { art: d.art } : {}),
      };
      setStored(d);
      setSavedFields(now);
      setFields(now);
    })();
    return () => {
      live = false;
    };
  }, [id, profileId]);

  const chosen = presets.find((p) => p.id === fields.presetId);
  const showCommanders = deckHasCommanders(chosen);
  const commanders = showCommanders
    ? [first, partner ? second : ""].map((c) => c.trim()).filter(Boolean)
    : [];
  /** A deck nobody named is called after its commander. */
  const finalName = name.trim() || commanders[0] || "";
  const dirty = !same(fields, savedFields);

  /** PROF-010: picking the first commander gives an art-less deck that commander's art. */
  const pickFirst = (pick: CommanderPick) => {
    const next = deckArtForCommander(art, artAuto, pick.card);
    set({ first: pick.name, ...(next ? { art: next } : {}) });
    if (next && next !== art) {
      setArtAuto(true);
      void cacheRemoteArt(next.value);
    }
  };

  const persist = async (): Promise<boolean> => {
    if (!finalName) {
      setError(true);
      return false;
    }
    if (!id && !(await canCreateDeck(profileId))) return false;
    const { presetId: _old, art: _oldArt, ...rest } = stored ?? ({} as Partial<Deck>);
    await saveDeck({
      ...rest,
      profileId,
      ...(id ? { id } : {}),
      name: finalName,
      ...(fields.presetId ? { presetId: fields.presetId } : {}),
      commanders,
      ...(art ? { art } : {}),
    });
    setSavedFields(fields);
    return true;
  };
  useLeaveGuard(dirty, finalName ? { onSave: persist } : {});

  /** PROF-010: one tap deletes, one tap brings everything back (past games never lost the link). */
  const remove = async (deck: Deck) => {
    await deleteDeck(deck.id);
    onDone();
    show({
      message: t("profiles.deckDeleted", { name: deck.name }),
      actionLabel: t("common.undo"),
      durationMs: 8000,
      onAction: () => void restoreDeck(deck),
    });
  };

  return (
    <PageShell
      title={savedFields.name || t("profiles.newDeck")}
      testId="profiles-page"
      footer={
        <SaveButton
          saved={!dirty && !!id}
          label={t(id ? "common.save" : "seat.profiles.saveDeck")}
          testId="deck-save"
          onSave={() => void persist().then((ok) => ok && onDone())}
        />
      }
    >
      <div className="flex flex-col gap-3 pt-4" data-testid="deck-editor">
        <label htmlFor={presetId} className="text-sm text-fg-muted">
          {t("seat.profiles.preset")}
        </label>
        <select
          id={presetId}
          data-testid="deck-preset"
          className={inputCls}
          value={fields.presetId}
          onChange={(e) => set({ presetId: e.target.value })}
        >
          <option value="">{t("seat.profiles.presetAny")}</option>
          {fields.presetId && !chosen && presetsLoaded && (
            <option value={fields.presetId}>{t("setups.tile.missing")}</option>
          )}
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {showCommanders && (
          <>
            <span className="text-sm text-fg-muted">{t("profiles.commander.label")}</span>
            <CommanderInput
              label={t("seat.commander.nameN", { n: 1 })}
              placeholder={t("seat.commander.placeholder")}
              testId="deck-commander-0"
              className={inputCls}
              value={first}
              onChange={(v) => set({ first: v })}
              onPick={pickFirst}
            />
            {partner ? (
              <CommanderInput
                partner
                label={t("seat.commander.nameN", { n: 2 })}
                placeholder={t("seat.commander.placeholder2")}
                testId="deck-commander-1"
                className={inputCls}
                value={second}
                onChange={(v) => set({ second: v })}
                onPick={(pick) => set({ second: pick.name })}
              />
            ) : null}
            <ListRow
              title={t("seat.commander.partner")}
              subtitle={t("seat.commander.partnerHelp")}
              control={
                <Toggle
                  checked={partner}
                  onChange={(on) => set({ partner: on })}
                  label={t("seat.commander.partner")}
                  testId="deck-partner"
                />
              }
            />
          </>
        )}
        <label htmlFor={nameId} className="text-sm text-fg-muted">
          {t("seat.profiles.deckName")}
        </label>
        <input
          id={nameId}
          data-testid="deck-name-input"
          className={inputCls}
          value={name}
          placeholder={commanders[0]}
          maxLength={MAX_PROFILE_NAME}
          autoComplete="off"
          aria-invalid={error}
          onChange={(e) => set({ name: e.target.value })}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {t("seat.profiles.nameRequired")}
          </p>
        )}
        <BackgroundField
          art={art}
          onChange={(next) => {
            set({ art: next });
            setArtAuto(false);
          }}
          fallbackColor={owner?.color ?? PALETTE[0]!}
          help={t("profiles.bg.deckHelp")}
          commanderNames={commanders}
          testId="deck-bg"
        />
        {stored && (
          <Button
            variant="danger"
            className="mt-4"
            data-testid="deck-delete"
            onClick={() => void remove(stored)}
          >
            {t("seat.profiles.deleteDeck")}
          </Button>
        )}
      </div>
    </PageShell>
  );
}
