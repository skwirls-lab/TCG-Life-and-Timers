"use client";
/** Loads what "Who's playing tonight?" and the commander suggestions need (see ./regulars.ts). */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Preset } from "@/engine";
import { listAllPresets } from "@/lib/customPresets";
import { getDb } from "@/lib/db";
import { splitDecks, type GameDecks } from "@/lib/profiles/decks";
import { sameProfileName } from "@/lib/profiles/link";
import { listDecks, listRecent } from "@/lib/profiles/repo";
import type { Deck, PlayerProfile } from "@/lib/profiles/types";
import { hydrateRecord } from "@/lib/records/hydrate";
import type { GameRecord } from "@/lib/records/types";
import { listBuiltInPresets } from "@/presets";
import { regularsFrom, type Regular } from "./regulars";

/** Who plays *these days*: older games don't decide who sits down tonight. */
const RECENT_GAMES = 100;

interface TableHistory {
  profiles: PlayerProfile[];
  records: GameRecord[];
  decks: Map<string, Deck[]>;
  presets: Map<string, Preset>;
}

const NOTHING: TableHistory = {
  profiles: [],
  records: [],
  decks: new Map(),
  presets: new Map(),
};

async function load(): Promise<TableHistory> {
  const [profiles, rows, presets] = await Promise.all([
    listRecent(),
    getDb().records.orderBy("endedAt").reverse().limit(RECENT_GAMES).toArray(),
    listAllPresets(),
  ]);
  const decks = await Promise.all(
    profiles.map(async (p) => [p.id, await listDecks(p.id)] as const),
  );
  return {
    profiles,
    records: rows.map(hydrateRecord),
    decks: new Map(decks),
    // Hidden built-ins included: a deck may still be for one.
    presets: new Map(
      [...listBuiltInPresets({ includeHidden: true }), ...presets].map((p) => [p.id, p]),
    ),
  };
}

export interface Regulars {
  loaded: boolean;
  regulars: Regular[];
  records: GameRecord[];
  /** The profile somebody called `name` probably means. */
  profileNamed(name: string): PlayerProfile | undefined;
  /** A profile's decks for a game type, most recently used first. */
  decksFor(profileId: string, preset: Preset): GameDecks;
  /** Profiles or decks changed here: read them again. */
  refresh(): void;
}

export function useRegulars(): Regulars {
  const [data, setData] = useState<TableHistory | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    load()
      .catch((e: unknown) => {
        console.warn("[setup] could not read past players", e);
        return NOTHING;
      })
      .then((next) => alive && setData(next));
    return () => {
      alive = false;
    };
  }, [version]);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return useMemo(() => {
    const { profiles, records, decks, presets } = data ?? NOTHING;
    return {
      loaded: data !== null,
      regulars: regularsFrom(profiles, records),
      records,
      profileNamed: (name) => profiles.find((p) => sameProfileName(p.name, name)),
      decksFor: (id, preset) => splitDecks(decks.get(id) ?? [], preset, presets),
      refresh,
    };
  }, [data, refresh]);
}
