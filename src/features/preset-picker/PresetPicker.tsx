"use client";
/**
 * Preset picker (PRE-003, PRE-012): search, Pinned, Recent, then every preset grouped by game.
 * A card is one tap target with the rules in a line; the chosen one opens up with the whole
 * quick-ref, "Pin to top", the official rules and a "verify" hint when a value is unverified.
 * Recent / pinned (stored as "favorites") are device-level (Dexie kv).
 */
import { SHOW_VERIFY_HINTS } from "@/lib/presets/verifyHints";
import { Check, ExternalLink, Pin, Search, TriangleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { Preset } from "@/engine";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/presets";
import { cn } from "@/lib/ui/cn";
import { hasUnverifiedValues, listBuiltInPresets } from "@/presets";
import { groupByGame, resolveIds, searchPresets, slug } from "./model";
import { usePresetPrefs } from "./usePresetPrefs";

export interface PresetPickerProps {
  /** Selected preset id. */
  value?: string;
  onChange: (presetId: string, preset: Preset) => void;
  /** Defaults to the visible built-in presets. */
  presets?: readonly Preset[];
  /** Push the chosen preset to "Recent" on select (default true). */
  recordRecent?: boolean;
  testId?: string;
}

export function PresetPicker({
  value,
  onChange,
  presets,
  recordRecent = true,
  testId = "preset-picker",
}: PresetPickerProps) {
  const all = useMemo(() => presets ?? listBuiltInPresets(), [presets]);
  const [query, setQuery] = useState("");
  const prefs = usePresetPrefs();
  const searchId = useId();
  const results = useMemo(() => searchPresets(all, query), [all, query]);
  const groups = useMemo(() => groupByGame(results), [results]);
  const searching = query.trim().length > 0;
  const favorites = searching ? [] : resolveIds(prefs.favorites, all);
  const recent = searching
    ? []
    : resolveIds(prefs.recent, all).filter((p) => !prefs.favorites.includes(p.id));
  // A game type can be listed twice (pinned and under its game): only the first one opens up.
  const listed = [favorites, recent, ...groups.map((g) => g.presets)];
  const openIn = listed.findIndex((list) => list.some((p) => p.id === value));

  const select = (p: Preset) => {
    if (recordRecent) prefs.addRecent(p.id);
    onChange(p.id, p);
  };
  const rows = (section: number) =>
    listed[section]!.map((p) => (
      <PresetRow
        key={p.id}
        preset={p}
        selected={p.id === value}
        open={p.id === value && section === openIn}
        favorite={prefs.favorites.includes(p.id)}
        onSelect={() => select(p)}
        onToggleFavorite={() => prefs.toggleFavorite(p.id)}
      />
    ));

  return (
    <div
      className="flex flex-col gap-2"
      data-testid={testId}
      data-loaded={String(prefs.loaded)}
      data-saved={String(prefs.saved)}
    >
      <label htmlFor={searchId} className="sr-only">
        {t("presets.picker.search")}
      </label>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3">
        <Search aria-hidden size={20} className="text-fg-muted" />
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("presets.picker.search")}
          className="min-h-12 min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-fg-muted"
          data-testid="preset-search"
          autoComplete="off"
        />
      </div>

      {favorites.length > 0 && (
        <Group title={t("presets.picker.favorites")} id="favorites">
          {rows(0)}
        </Group>
      )}
      {recent.length > 0 && (
        <Group title={t("presets.picker.recent")} id="recent">
          {rows(1)}
        </Group>
      )}
      {groups.map((g, i) => (
        <Group key={g.game} title={g.game} id={`game-${slug(g.game)}`}>
          {rows(i + 2)}
        </Group>
      ))}
      {results.length === 0 && (
        <p className="py-6 text-center text-fg-muted" data-testid="preset-no-results">
          {t("presets.picker.noResults", { query: query.trim() })}
        </p>
      )}
      <p className="pt-2 text-xs text-fg-muted">{t("presets.disclaimer")}</p>
    </div>
  );
}

function Group({ title, id, children }: { title: string; id: string; children: React.ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-testid={`preset-section-${id}`} className="mt-3">
      <h3
        id={headingId}
        className="mb-1 text-sm font-semibold uppercase tracking-wide text-fg-muted"
      >
        {title}
      </h3>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

interface RowProps {
  preset: Preset;
  selected: boolean;
  /** Show the details (the chosen card, once per list). */
  open: boolean;
  favorite: boolean;
  onSelect: () => void;
  onToggleFavorite: () => void;
}

const action =
  "inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium transition hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent";

function PresetRow({ preset: p, selected, open, favorite, onSelect, onToggleFavorite }: RowProps) {
  const unverified = SHOW_VERIFY_HINTS && hasUnverifiedValues(p);
  const players =
    p.minPlayers === p.maxPlayers
      ? t("presets.picker.playersFixed", { min: p.minPlayers })
      : t("presets.picker.players", { min: p.minPlayers, max: p.maxPlayers });
  return (
    <li
      data-testid={`preset-row-${p.id}`}
      data-selected={String(selected)}
      className={cn("rounded-2xl bg-surface", selected && "ring-2 ring-accent")}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        data-testid={`preset-select-${p.id}`}
        className={cn(
          "flex w-full flex-col gap-0.5 rounded-2xl px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent",
          !selected && "hover:bg-surface-2",
        )}
      >
        <span className="flex w-full items-center gap-2 text-lg leading-tight text-fg">
          <span className="truncate">{p.name}</span>
          {!p.builtIn && (
            <span
              className="shrink-0 rounded-full bg-accent/15 px-2 text-xs font-semibold text-accent"
              data-testid={`preset-custom-${p.id}`}
            >
              {t("presets.picker.custom")}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-2 text-accent">
            {favorite && !open && <Pin aria-hidden size={16} fill="currentColor" />}
            {selected && (
              <>
                <Check aria-hidden size={20} />
                <span className="sr-only">{t("presets.picker.selected")}</span>
              </>
            )}
          </span>
        </span>
        <span className={cn("w-full text-sm text-fg-muted", !open && "truncate")}>
          {p.format && p.format !== p.name ? `${p.format} · ${players}` : players}
        </span>
        <span
          className={cn(
            "w-full text-sm leading-snug",
            open ? "mt-1 text-fg" : "truncate text-fg-muted",
          )}
          data-testid={`preset-summary-${p.id}`}
        >
          {p.rulesSummary}
        </span>
        {open && unverified && (
          <span
            className="mt-1 flex items-center gap-1 text-xs text-warning"
            data-testid={`preset-verify-${p.id}`}
          >
            <TriangleAlert aria-hidden size={14} />
            {t("presets.picker.verify")}
          </span>
        )}
      </button>
      {open && (
        <div className="flex flex-wrap gap-1 px-1 pb-1">
          <button
            type="button"
            aria-pressed={favorite}
            aria-label={t(favorite ? "presets.picker.unfavorite" : "presets.picker.favorite", {
              name: p.name,
            })}
            onClick={onToggleFavorite}
            data-testid={`preset-fav-${p.id}`}
            className={cn(action, favorite ? "text-accent" : "text-fg")}
          >
            <Pin aria-hidden size={18} fill={favorite ? "currentColor" : "none"} />
            {t(favorite ? "presets.picker.pinned" : "presets.picker.pin")}
          </button>
          {p.rulesUrl && (
            <a
              href={p.rulesUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("presets.picker.rulesFor", { name: p.name })}
              data-testid={`preset-rules-${p.id}`}
              className={cn(action, "text-fg")}
            >
              <ExternalLink aria-hidden size={18} />
              {t("presets.picker.rules")}
            </a>
          )}
        </div>
      )}
    </li>
  );
}
