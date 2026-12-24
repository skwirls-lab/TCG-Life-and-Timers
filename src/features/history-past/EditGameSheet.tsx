"use client";
/**
 * HIST-035 "Edit game": who won (or a draw), and per seat who it was and what they played. Picking
 * another person moves the result to them, in the players' and decks' stats too (./editModel).
 */
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, Sheet, useSnackbar } from "@/components/ui";
import type { Preset } from "@/engine";
import { CommanderInput } from "@/features/profiles/CommanderInput";
import { commandersPlayed } from "@/features/setup/regulars";
import { useRegulars, type Regulars } from "@/features/setup/useRegulars";
import { getAnyPreset } from "@/lib/customPresets";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/historyPast";
import "@/lib/i18n/scoped/profiles";
import { useBackLevels } from "@/lib/nav/backLevels";
import { usesCommanders } from "@/lib/presets/family";
import { updateRecord, type GameRecord } from "@/lib/records";
import { cn } from "@/lib/ui/cn";
import {
  buildEdit,
  editResult,
  editSeats,
  pickPerson,
  samePerson,
  typeName,
  type EditSeat,
  type Person,
} from "./editModel";

const FIELD =
  "min-h-12 w-full rounded-xl border border-border bg-bg px-3 text-base text-fg outline-none focus:border-accent";
/** More names than this is a list to search: typing the name is quicker. */
const MAX_PEOPLE = 12;
const MAX_DECKS = 8;

function Chip({
  selected,
  onClick,
  testId,
  role,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  testId: string;
  role?: "radio";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={role}
      {...(role ? { "aria-checked": selected } : { "aria-pressed": selected })}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "min-h-11 max-w-full truncate rounded-full px-4 focus-visible:outline-2 focus-visible:outline-accent",
        selected ? "bg-surface-3 ring-2 ring-accent" : "bg-surface-2",
      )}
    >
      {children}
    </button>
  );
}

const played = (s: EditSeat) => s.deckName.trim() || s.commanders.filter(Boolean).join(" / ");

export function EditGameSheet({ record, onClose }: { record: GameRecord; onClose: () => void }) {
  const show = useSnackbar((s) => s.show);
  const data = useRegulars();
  const [preset, setPreset] = useState<Preset | undefined>(undefined);
  const [seats, setSeats] = useState(() => editSeats(record));
  const [result, setResult] = useState(() => editResult(record));
  const [editing, setEditing] = useState<number | null>(null);
  /** Focus follows into the seat and back to the row it was opened from. */
  const list = useRef<HTMLUListElement>(null);
  const opened = useRef<number | null>(null);
  useEffect(() => {
    if (editing === null && opened.current !== null)
      list.current?.children[opened.current]?.querySelector("button")?.focus();
    opened.current = editing;
  }, [editing]);
  useBackLevels("edit-game", editing === null ? 0 : 1, () => setEditing(null), { silent: true });

  useEffect(() => {
    let live = true;
    void getAnyPreset(record.presetId)
      .catch(() => undefined)
      .then((p) => live && setPreset(p));
    return () => {
      live = false;
    };
  }, [record.presetId]);

  const save = async () => {
    const edit = buildEdit(record, seats, result);
    if (edit) {
      await updateRecord(record.id, edit);
      show({ message: t("historyPast.edit.saved") });
    }
    onClose();
  };

  const results = [
    ...(record.winners.length > 1
      ? [
          {
            value: "same",
            label: seats
              .filter((s) => record.winners.includes(s.seatId))
              .map((s) => s.name)
              .join(" & "),
          },
        ]
      : []),
    ...seats.map((s) => ({ value: s.seatId, label: s.name })),
    { value: "draw", label: t("historyPast.who.draw") },
    { value: "none", label: t("historyPast.who.none") },
  ];

  return (
    <Sheet open onClose={onClose} title={t("historyPast.edit.title")} testId="edit-game">
      {editing !== null ? (
        <SeatEditor
          key={editing}
          index={editing}
          seats={seats}
          onChange={setSeats}
          onDone={() => setEditing(null)}
          data={data}
          preset={preset}
          commanders={
            (preset ? usesCommanders(preset) : false) ||
            record.players.some((p) => p.commanders.length > 0)
          }
        />
      ) : (
        <>
          <fieldset>
            <legend className="mb-2 text-fg-muted">{t("historyPast.who.title")}</legend>
            <div
              className="flex flex-wrap gap-2"
              role="radiogroup"
              aria-label={t("historyPast.who.title")}
            >
              {results.map((o) => (
                <Chip
                  key={o.value}
                  role="radio"
                  selected={result === o.value}
                  onClick={() => setResult(o.value)}
                  testId={`edit-winner-${o.value}`}
                >
                  {o.label}
                </Chip>
              ))}
            </div>
          </fieldset>
          <h3 className="mb-2 mt-4 text-fg-muted">{t("historyPast.edit.players")}</h3>
          <ul ref={list} className="overflow-hidden rounded-2xl bg-surface-2">
            {seats.map((s, i) => (
              <li key={s.seatId} className="border-t border-border first:border-t-0">
                <button
                  type="button"
                  onClick={() => setEditing(i)}
                  data-testid={`edit-seat-${i}`}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{ background: s.color }}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-lg leading-tight">{s.name}</span>
                    <span className="truncate text-sm text-fg-muted">
                      {played(s) || t("historyPast.edit.noDeck")}
                    </span>
                  </span>
                  <ChevronRight aria-hidden size={20} className="shrink-0 text-fg-muted" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-fg-muted">{t("historyPast.edit.hint")}</p>
          <Button
            className="mt-3"
            block
            variant="primary"
            onClick={() => void save()}
            data-testid="edit-save"
          >
            {t("historyPast.edit.save")}
          </Button>
        </>
      )}
    </Sheet>
  );
}

interface SeatEditorProps {
  index: number;
  seats: EditSeat[];
  onChange: (seats: EditSeat[]) => void;
  onDone: () => void;
  data: Regulars;
  preset: Preset | undefined;
  /** This game has commanders. */
  commanders: boolean;
}

function SeatEditor({ index, seats, onChange, onDone, data, preset, commanders }: SeatEditorProps) {
  const nameId = useId();
  const deckId = useId();
  const seat = seats[index]!;
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.focus(), []);
  const patch = (p: Partial<EditSeat>) =>
    onChange(seats.map((s, i) => (i === index ? { ...s, ...p } : s)));

  const people: Person[] = data.regulars
    .slice(0, MAX_PEOPLE)
    .map((r) => ({ name: r.name, ...(r.profile ? { profileId: r.profile.id } : {}) }));
  const profile =
    seat.profileId && data.regulars.find((r) => r.profile?.id === seat.profileId)?.profile;

  const { fitting, other } =
    seat.profileId && preset ? data.decksFor(seat.profileId, preset) : { fitting: [], other: [] };
  const decks = [...fitting, ...other];
  const known = new Set(decks.map((d) => d.commanders.join("|")));
  const recent = preset
    ? commandersPlayed(seat, preset, data.records).filter((c) => !known.has(c.commanders.join("|")))
    : [];
  const choices = [
    ...decks.map((d) => ({
      key: d.id,
      label: d.name,
      selected: seat.deckId === d.id,
      pick: { deckId: d.id, deckName: d.name, commanders: d.commanders },
    })),
    ...recent.map((c) => ({
      key: c.commanders.join("|"),
      label: c.commanders.join(" / "),
      selected: !seat.deckId && c.commanders.join("|") === seat.commanders.join("|"),
      pick: { deckId: undefined, deckName: "", commanders: c.commanders },
    })),
  ].slice(0, MAX_DECKS);

  /** A commander typed by hand is no longer the linked deck. */
  const commander = (i: number, text: string) => {
    const list = [...seat.commanders];
    while (list.length <= i) list.push("");
    list[i] = text;
    patch({
      commanders: list,
      ...(seat.deckId ? { deckId: undefined, deckName: "" } : {}),
    });
  };

  return (
    <div ref={top} tabIndex={-1} className="outline-none" data-testid="edit-seat">
      <div className="-ml-2 flex items-center gap-1">
        <IconButton label={t("common.back")} onClick={onDone} data-testid="edit-seat-back">
          <ArrowLeft size={24} />
        </IconButton>
        <h3 className="flex min-w-0 items-center gap-2 text-lg font-semibold">
          <span
            aria-hidden
            className="size-3.5 shrink-0 rounded-full"
            style={{ background: seat.color }}
          />
          <span className="truncate">{t("historyPast.edit.whoWasIt")}</span>
        </h3>
      </div>

      {people.length > 0 && (
        <div
          role="group"
          aria-label={t("historyPast.edit.whoWasIt")}
          className="mt-1 flex flex-wrap gap-2"
        >
          {people.map((p, i) => (
            <Chip
              key={p.profileId ?? p.name}
              selected={samePerson(seat, p)}
              onClick={() => onChange(pickPerson(seats, index, p))}
              testId={`edit-person-${i}`}
            >
              {p.name}
            </Chip>
          ))}
        </div>
      )}
      <label htmlFor={nameId} className="mt-3 block text-sm text-fg-muted">
        {t(people.length > 0 ? "historyPast.edit.otherName" : "historyPast.edit.name")}
      </label>
      <input
        id={nameId}
        value={seat.name}
        maxLength={40}
        autoComplete="off"
        onChange={(e) => {
          const name = e.target.value;
          onChange(typeName(seats, index, name, data.profileNamed(name)?.id));
        }}
        className={cn(FIELD, "mt-1")}
        data-testid="edit-name"
      />
      <p className="mt-1 text-sm text-fg-muted" data-testid="edit-counts-for">
        {profile
          ? t("historyPast.edit.countsProfile", { name: profile.name })
          : t("historyPast.edit.countsName", { name: seat.name.trim() || "…" })}
      </p>

      <h4 className="mt-4 text-fg-muted">
        {t(commanders ? "historyPast.edit.deckAndCommander" : "historyPast.edit.deck")}
      </h4>
      {choices.length > 0 && (
        <div
          role="group"
          aria-label={t("historyPast.edit.knownDecks", { name: seat.name })}
          className="mt-2 flex flex-wrap gap-2"
        >
          {choices.map((c, i) => (
            <Chip
              key={c.key}
              selected={c.selected}
              onClick={() => patch(c.pick)}
              testId={`edit-deck-option-${i}`}
            >
              {c.label}
            </Chip>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-col gap-2">
        {commanders &&
          Array.from({ length: Math.max(1, seat.commanders.length) }, (_, i) => (
            <CommanderInput
              key={i}
              value={seat.commanders[i] ?? ""}
              onChange={(text) => commander(i, text)}
              onPick={(p) => commander(i, p.name)}
              partner={i > 0}
              label={t(i > 0 ? "profiles.commander.partnerLabel" : "profiles.commander.label")}
              placeholder={t(
                i > 0 ? "profiles.commander.partnerLabel" : "profiles.commander.label",
              )}
              testId={`edit-commander-${i}`}
              className={FIELD}
            />
          ))}
        <label htmlFor={deckId} className="sr-only">
          {t("historyPast.edit.deckName")}
        </label>
        <input
          id={deckId}
          value={seat.deckName}
          maxLength={60}
          autoComplete="off"
          placeholder={t("historyPast.edit.deckName")}
          onChange={(e) => patch({ deckId: undefined, deckName: e.target.value })}
          className={FIELD}
          data-testid="edit-deck"
        />
      </div>
      <Button
        className="mt-4"
        block
        variant="primary"
        onClick={onDone}
        data-testid="edit-seat-done"
      >
        {t("historyPast.edit.done")}
      </Button>
    </div>
  );
}
