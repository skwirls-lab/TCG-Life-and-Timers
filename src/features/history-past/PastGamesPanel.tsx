"use client";
/**
 * Past Games (PRD §12.2): sub-tabs Games · Players · Decks · Insights, a Filter bar with chips
 * and Export (⤓). Free-tier gating per §17.2 through `useCan` / `useLimit`: the stats count every
 * game for everybody; the free plan opens the most recent games only, whatever the filter.
 */
import { useMemo, useState } from "react";
import { Download, History, SlidersHorizontal } from "lucide-react";
import { Button, IconButton, Tabs } from "@/components/ui";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/historyPast";
import { useCan, useLimit } from "@/lib/entitlements/store";
import {
  activeFilterKeys,
  applyFilter,
  freeTierFilter,
  identityNames,
  type RecordFilter,
} from "@/lib/stats";
import { useBackLevels } from "@/lib/nav/backLevels";
import { cn } from "@/lib/ui/cn";
import { DeckDetailView, DecksTab } from "./DecksTab";
import { ExportSheet } from "./ExportSheet";
import { FilterChips, FilterSheet } from "./FilterSheet";
import { gameNumbers } from "./format";
import { GoToGame } from "@/features/history-current/GoToGame";
import { GameDetail } from "./GameDetail";
import { GamesTab } from "./GamesTab";
import { InsightsTab } from "./InsightsTab";
import { PlayerDetailView, PlayersTab } from "./PlayersTab";
import { useRecords } from "./useRecords";

type Tab = "games" | "players" | "decks" | "insights";
type Detail =
  { kind: "game"; id: string } | { kind: "player"; id: string } | { kind: "deck"; id: string };

export function PastGamesPanel() {
  const all = useRecords();
  const [tab, setTab] = useState<Tab>("games");
  const [detail, setDetail] = useState<Detail | null>(null);
  const back = () => setDetail(null);
  useBackLevels("history", detail ? 1 : 0, back);
  const [filter, setFilter] = useState<RecordFilter>({});
  const [sheet, setSheet] = useState<"filter" | "export" | null>(null);

  const canFilter = useCan("historyFiltersAll");
  const canPlayerDetail = useCan("historyPlayerDetail");
  const canDecks = useCan("historyDecks");
  const canInsights = useCan("historyInsightsFull");
  const canExport = useCan("historyExport");
  const visibleLimit = useLimit("historyVisibleGames");
  const deckPreview = useLimit("decksPreview");

  const applied = useMemo(() => (canFilter ? filter : freeTierFilter(filter)), [canFilter, filter]);
  const records = useMemo(() => applyFilter(all ?? [], applied), [all, applied]);
  const numbers = useMemo(() => gameNumbers(all ?? []), [all]);
  const names = useMemo(() => identityNames(all ?? []), [all]);
  const opts = { includeDefaultNames: applied.includeDefaultNames === true };
  // HIST-007: which games can be opened is decided before the filter, so no date range brings
  // another game into view.
  const { open, locked } = useMemo(() => {
    const viewable = new Set((all ?? []).slice(0, visibleLimit).map((r) => r.id));
    const inView = records.filter((r) => viewable.has(r.id));
    return { open: inView, locked: records.length - inView.length };
  }, [all, records, visibleLimit]);

  if (all === null) {
    return (
      <p className="mt-10 text-center text-fg-muted" data-testid="past-loading">
        {t("historyPast.loading")}
      </p>
    );
  }
  if (all.length === 0) {
    return (
      <div className="mt-10 flex flex-col items-center gap-3 text-center" data-testid="past-games">
        <History size={40} aria-hidden className="text-fg-muted" />
        <p className="text-xl" data-testid="past-empty">
          {t("historyPast.empty")}
        </p>
        <p className="max-w-xs text-fg-muted">{t("historyPast.emptyHint")}</p>
        <GoToGame />
      </div>
    );
  }

  const record = detail?.kind === "game" ? all.find((r) => r.id === detail.id) : undefined;

  let body;
  if (detail?.kind === "game" && record) {
    body = <GameDetail record={record} number={numbers.get(record.id) ?? 0} onBack={back} />;
  } else if (detail?.kind === "player") {
    body = (
      <PlayerDetailView
        records={records}
        identity={detail.id}
        opts={opts}
        allowed={canPlayerDetail}
        onBack={back}
      />
    );
  } else if (detail?.kind === "deck") {
    body = <DeckDetailView records={records} deckKey={detail.id} onBack={back} />;
  } else {
    body = (
      <>
        <div className="mt-3">
          <Tabs
            label={t("historyPast.tabs")}
            value={tab}
            onChange={setTab}
            testId="past-tabs"
            tabs={[
              { value: "games", label: t("historyPast.tab.games") },
              { value: "players", label: t("historyPast.tab.players") },
              { value: "decks", label: t("historyPast.tab.decks") },
              { value: "insights", label: t("historyPast.tab.insights") },
            ]}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSheet("filter")}
            data-testid="past-filter"
            className={cn(
              "inline-flex min-h-12 items-center gap-2 rounded-xl bg-surface px-4",
              activeFilterKeys(filter).length > 0 && "text-accent",
            )}
          >
            <SlidersHorizontal size={20} aria-hidden />
            {t("historyPast.filter")}
          </button>
          <IconButton
            label={t("historyPast.export")}
            onClick={() => setSheet("export")}
            data-testid="past-export"
          >
            <Download size={22} aria-hidden />
          </IconButton>
        </div>
        <FilterChips value={filter} names={names} onChange={setFilter} />
        {records.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3" data-testid="past-no-match">
            <p className="text-fg-muted">{t("historyPast.noMatch")}</p>
            <Button onClick={() => setFilter({})}>{t("historyPast.clearFilter")}</Button>
          </div>
        ) : (
          <div role="tabpanel" aria-label={t(`historyPast.tab.${tab}`)}>
            {tab === "games" && (
              <GamesTab
                records={open}
                numbers={numbers}
                locked={locked}
                onOpen={(id) => setDetail({ kind: "game", id })}
              />
            )}
            {tab === "players" && (
              <PlayersTab
                records={records}
                opts={opts}
                onToggleDefaults={(v) => setFilter((f) => ({ ...f, includeDefaultNames: v }))}
                onOpen={(id) => setDetail({ kind: "player", id })}
              />
            )}
            {tab === "decks" && (
              <DecksTab
                records={records}
                opts={opts}
                allowed={canDecks}
                previewCount={deckPreview}
                onOpen={(id) => setDetail({ kind: "deck", id })}
              />
            )}
            {tab === "insights" && (
              <InsightsTab records={records} opts={opts} allowed={canInsights} />
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <div data-testid="past-games">
      {body}
      {sheet === "filter" && (
        <FilterSheet
          records={all}
          value={filter}
          allowAll={canFilter}
          onApply={setFilter}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "export" && (
        <ExportSheet records={records} allowed={canExport} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}
