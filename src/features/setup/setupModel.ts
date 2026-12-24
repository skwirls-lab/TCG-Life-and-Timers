/**
 * Setup wizard state (GAME-001, LAY-005, GAME-013): pure functions so the flow is unit-testable.
 * preset → players + layout → seats → options → Start.
 *
 * Nothing a player typed is thrown away by looking around: seats cut off by a smaller table wait
 * on the `bench` and come back with a bigger one, and each game type keeps its own settings while
 * the wizard is open (`visited`).
 */
import {
  SEAT_COLORS,
  primaryCounter,
  type ArtRef,
  type FirstPlayerRule,
  type NewGameConfig,
  type Preset,
  type TimerConfig,
} from "@/engine";
import { gameFamily, usesCommanders } from "@/lib/presets/family";
import { selectionToSeatActions } from "@/lib/profiles/apply";
import { sameProfileName } from "@/lib/profiles/link";
import type { ProfileSelection } from "@/lib/profiles/types";
import { applyPresetDefaults, type PresetDefaults } from "@/state/presetDefaults";
import { normalizeLayoutId } from "@/features/settings/layoutVariants";
import { perSeatChips } from "@/presets";
import { modeFamily } from "@/features/timer/seatTimes";

export { usesCommanders };

export const SETUP_STEPS = ["preset", "players", "seats", "options"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Players chips are capped at 2–6 for everyone; 7–8 are Pro (§13.1-A, Q8). */
export const FREE_MAX_PLAYERS = 6;

export interface SetupSeat {
  /** Stable React key (not the engine seat id). */
  key: string;
  name: string;
  color: string;
  /** The loaded profile. The seat only counts for it while it carries its name (`seatLink`). */
  profileId?: string;
  profileName?: string;
  /** The loaded deck. It only counts with that profile, game and commander (`seatLink`). */
  deckId?: string;
  deckName?: string;
  /** Commanders that came with the deck (typed ones are never replaced by "no deck"). */
  deckCommanders?: string[];
  /** The kind of game the deck was picked for (`gameFamily`). */
  deckGame?: string;
  art?: ArtRef;
  contrast?: boolean;
  commanders: string[];
  /** PRE-013 per-seat primary start; undefined = the game's start value. */
  start?: number;
  /** PRE-013 per-seat primary threshold; undefined = the preset's threshold. */
  threshold?: number;
  /** TMR-060 extra starting time on the clock (used while `timer.seatExtraMs` is on). */
  clockExtraMs?: number;
}

/** What belongs to one game type rather than to the people at the table. */
interface GameSettings {
  players: number;
  tableSize: number;
  layoutId: string;
  startValue: number | null;
  enabledCounters: string[];
  firstPlayerRule: FirstPlayerRule;
  timer: TimerConfig;
  commanderArt: boolean;
  defaults?: PresetDefaults;
  /** Seat key → its own start / threshold of this game's main counter. */
  perSeat: Record<string, Pick<SetupSeat, "start" | "threshold">>;
}

export interface SetupState {
  step: number;
  presetId: string;
  players: number;
  /** The player count chosen on the Players step (or the game type's); seats added by tapping a
   *  regular's face go above it and give it back when they leave. */
  tableSize: number;
  layoutId: string;
  seats: SetupSeat[];
  /** Filled-in seats a smaller table cut off, in order. */
  bench: SetupSeat[];
  /** Settings of the game types looked at so far, by id. */
  visited: Record<string, GameSettings>;
  /** Primary counter start override; null = the preset (or saved default) value. */
  startValue: number | null;
  enabledCounters: string[];
  firstPlayerRule: FirstPlayerRule;
  /** §13.1-C clock for the new game (preset default + stored default; D-058). */
  timer: TimerConfig;
  /** PROF-010/ART-008: "Set seat backgrounds to commanders" (commander-type presets). */
  commanderArt: boolean;
  /** Stored preset defaults (SET-012) for the chosen preset. */
  defaults?: PresetDefaults;
}

let keySeq = 0;
const nextKey = () => `seat-${++keySeq}`;

/** An empty seat in a colour nobody has yet. */
export function blankSeat(index: number, used: ReadonlySet<string>): SetupSeat {
  const color = SEAT_COLORS.find((c) => !used.has(c)) ?? SEAT_COLORS[index % SEAT_COLORS.length]!;
  return { key: nextKey(), name: "", color, commanders: [] };
}

/** Nobody sits here yet: no name, profile, commander or background. */
export function isEmptySeat(seat: SetupSeat): boolean {
  return (
    !seat.name.trim() &&
    seat.profileId === undefined &&
    !seat.commanders.some((c) => c.trim()) &&
    seat.art === undefined
  );
}

/** Seats for `players` people: extra seats go to the bench, and come back from it first. */
function seatPlayers(
  seats: readonly SetupSeat[],
  bench: readonly SetupSeat[],
  players: number,
): Pick<SetupState, "seats" | "bench"> {
  const all = [...seats, ...(seats.length < players ? bench : [])];
  return {
    seats: resizeSeats(all, players),
    bench: [
      ...all.slice(players).filter((s) => !isEmptySeat(s)),
      ...(seats.length < players ? [] : bench),
    ],
  };
}

/** Grow or shrink the seat list, keeping existing seats by index. */
export function resizeSeats(seats: readonly SetupSeat[], players: number): SetupSeat[] {
  const out = seats.slice(0, players);
  const used = new Set(out.map((s) => s.color));
  while (out.length < players) {
    const seat = blankSeat(out.length, used);
    used.add(seat.color);
    out.push(seat);
  }
  return out;
}

export function clampPlayers(preset: Preset, players: number): number {
  return Math.min(preset.maxPlayers, Math.max(preset.minPlayers, players));
}

/** Player-count chips for a preset (min…max; 7/8 flagged as Pro). */
export function playerChoices(preset: Preset): { value: number; pro: boolean }[] {
  const out: { value: number; pro: boolean }[] = [];
  for (let n = Math.max(2, preset.minPlayers); n <= Math.min(8, preset.maxPlayers); n++) {
    out.push({ value: n, pro: n > FREE_MAX_PLAYERS });
  }
  if (out.length === 0) out.push({ value: preset.minPlayers, pro: false });
  return out;
}

function defaultEnabled(preset: Preset): string[] {
  return preset.counters.filter((c) => c.enabledByDefault).map((c) => c.id);
}

/** Initial (or re-initialised) state for a preset, applying its stored defaults. */
export function stateForPreset(
  preset: Preset,
  defaults: PresetDefaults | undefined,
  prev?: Pick<SetupState, "seats" | "step"> & Partial<Pick<SetupState, "bench" | "visited">>,
): SetupState {
  const players = clampPlayers(preset, defaults?.players ?? preset.defaultPlayers);
  const primary = primaryCounter(preset);
  const savedStart = defaults?.startOverrides?.[primary.id];
  const people = seatPlayers(prev?.seats ?? [], prev?.bench ?? [], players);
  return {
    step: prev?.step ?? 0,
    presetId: preset.id,
    players,
    tableSize: players,
    layoutId: normalizeLayoutId(
      players,
      defaults?.layoutId ?? preset.defaults.layoutByPlayers?.[String(players)],
    ),
    // Per-seat values belong to the previous preset's primary counter.
    seats: people.seats.map(clearPerSeat),
    bench: people.bench.map(clearPerSeat),
    visited: { ...prev?.visited },
    startValue: savedStart ?? null,
    enabledCounters: defaults?.enabledCounters
      ? [...defaults.enabledCounters]
      : defaultEnabled(preset),
    firstPlayerRule:
      defaults?.options?.firstPlayerRule ??
      preset.defaults.options?.firstPlayerRule ??
      preset.defaults.firstPlayerRule,
    timer: withoutSeatExtra(completeTimer(preset, defaults?.timer)),
    commanderArt: commanderArtDefault(preset, defaults),
    ...(defaults ? { defaults } : {}),
  };
}

/**
 * A stored timer over the game type's own. A complete one (it has a mode) that names no round
 * timer means there is none, even when the game type starts with one.
 */
export function completeTimer(
  preset: Preset,
  stored: Partial<TimerConfig> | undefined,
): TimerConfig {
  const base = preset.defaults.timer;
  const { match, ...rest } = { ...base, ...stored };
  const kept = stored?.mode !== undefined ? stored.match : match;
  return kept ? { ...rest, match: kept } : rest;
}

/**
 * Choose another game type. The people stay (names, profiles, commanders); the settings are the
 * new game's own, or the ones it was left with when it was open before.
 */
export function switchGame(
  state: SetupState,
  preset: Preset,
  defaults: PresetDefaults | undefined,
): SetupState {
  if (preset.id === state.presetId) return state;
  const perSeat: GameSettings["perSeat"] = {};
  for (const s of [...state.seats, ...state.bench])
    if (s.start !== undefined || s.threshold !== undefined)
      perSeat[s.key] = {
        ...(s.start !== undefined ? { start: s.start } : {}),
        ...(s.threshold !== undefined ? { threshold: s.threshold } : {}),
      };
  const visited: SetupState["visited"] = {
    ...state.visited,
    [state.presetId]: {
      players: state.players,
      tableSize: state.tableSize,
      layoutId: state.layoutId,
      startValue: state.startValue,
      enabledCounters: state.enabledCounters,
      firstPlayerRule: state.firstPlayerRule,
      timer: state.timer,
      commanderArt: state.commanderArt,
      ...(state.defaults ? { defaults: state.defaults } : {}),
      perSeat,
    },
  };
  const next = stateForPreset(preset, defaults, { ...state, visited });
  const before = state.visited[preset.id];
  if (!before) return next;
  const { perSeat: own, ...settings } = before;
  const withOwn = (s: SetupSeat): SetupSeat => ({ ...clearPerSeat(s), ...own[s.key] });
  const people = seatPlayers(state.seats, state.bench, before.players);
  return {
    ...next,
    ...settings,
    seats: people.seats.map(withOwn),
    bench: people.bench.map(withOwn),
  };
}

function clearPerSeat(seat: SetupSeat): SetupSeat {
  const { start: _s, threshold: _t, ...rest } = seat;
  return rest;
}

export function setPlayers(state: SetupState, preset: Preset, players: number): SetupState {
  const n = clampPlayers(preset, players);
  return {
    ...state,
    players: n,
    tableSize: n,
    ...seatPlayers(state.seats, state.bench, n),
    layoutId: normalizeLayoutId(n, state.layoutId),
  };
}

/** The seats changed size (a player joined or left): count and layout follow. */
export function withSeats(state: SetupState, seats: SetupSeat[]): SetupState {
  return {
    ...state,
    players: seats.length,
    seats,
    layoutId: normalizeLayoutId(seats.length, state.layoutId),
  };
}

/**
 * Remove one seat (e.g. a regular who can't make it tonight); later seats move up. Never below
 * the preset's minimum player count.
 */
export function removeSeat(state: SetupState, preset: Preset, index: number): SetupState {
  if (state.seats.length <= preset.minPlayers || index < 0 || index >= state.seats.length)
    return state;
  const next = withSeats(
    state,
    state.seats.filter((_, i) => i !== index),
  );
  return { ...next, tableSize: next.players };
}

/** LAY-005: move a seat up (-1) or down (+1); turn order follows seat order. */
export function moveSeat(state: SetupState, index: number, dir: -1 | 1): SetupState {
  const to = index + dir;
  if (to < 0 || to >= state.seats.length) return state;
  const seats = [...state.seats];
  [seats[index], seats[to]] = [seats[to]!, seats[index]!];
  return { ...state, seats };
}

export function updateSeat(
  state: SetupState,
  index: number,
  patch: Partial<Omit<SetupSeat, "key">>,
): SetupState {
  return {
    ...state,
    seats: state.seats.map((s, i) => (i === index ? { ...s, ...patch } : s)),
  };
}

/** Two people-typed names that mean the same card. */
const sameCard = (a: string | undefined, b: string | undefined): boolean =>
  (a ?? "").trim().toLocaleLowerCase() === (b ?? "").trim().toLocaleLowerCase();

/**
 * PROF-002: a loaded profile (+ deck) sets name, color, art and commanders — the same seat
 * actions the seat menu dispatches (selectionToSeatActions), folded into the setup seat. A
 * commander somebody typed stays unless the deck brings its own; one that came with the previous
 * deck goes with it.
 */
export function applyProfile(
  state: SetupState,
  index: number,
  sel: ProfileSelection,
  preset?: Preset,
): SetupState {
  const current = state.seats[index];
  const fromDeck =
    !!current?.deckCommanders?.length && sameCard(current.commanders[0], current.deckCommanders[0]);
  const patch: Partial<SetupSeat> = {
    profileName: sel.profile.name,
    deckId: undefined,
    deckName: undefined,
    deckCommanders: undefined,
    deckGame: undefined,
    ...(fromDeck ? { commanders: [] } : {}),
  };
  for (const a of selectionToSeatActions(setupSeatId(index), sel, current)) {
    if (a.type === "SEAT_SET_PROFILE") {
      patch.profileId = a.profileId;
      if (a.name) patch.name = a.name;
      patch.deckId = a.deckId;
      patch.deckName = a.deckName;
      if (a.deckId && sel.deck?.presetId && preset) patch.deckGame = gameFamily(preset);
    } else if (a.type === "SEAT_SET_COLOR") patch.color = a.color;
    else if (a.type === "SEAT_SET_CONTRAST") patch.contrast = a.contrast;
    else if (a.type === "SEAT_SET_ART") patch.art = a.art;
    else if (a.type === "SEAT_SET_COMMANDERS") {
      patch.commanders = [...a.commanders];
      patch.deckCommanders = [...a.commanders];
    }
  }
  return updateSeat(state, index, patch);
}

/** The chip's ×: the seat keeps everything on it but no longer counts for the profile or deck. */
export function unlinkSeat(state: SetupState, index: number): SetupState {
  return updateSeat(state, index, {
    profileId: undefined,
    profileName: undefined,
    deckId: undefined,
    deckName: undefined,
    deckCommanders: undefined,
    deckGame: undefined,
  });
}

export interface SeatLink {
  profileId?: string;
  deckId?: string;
  deckName?: string;
}

/**
 * What a game with this seat counts for. The profile only under its own name (src/lib/profiles/
 * link.ts); the deck only with that profile, in the kind of game it was picked for, and while its
 * commander is the one being played.
 */
export function seatLink(seat: SetupSeat, preset: Preset): SeatLink {
  // A preset can carry the name of a deck that is gone.
  if (!seat.profileId) return seat.deckName ? { deckName: seat.deckName } : {};
  if (!sameProfileName(seat.profileName ?? seat.name, seat.name)) return {};
  const deck =
    seat.deckId !== undefined &&
    (seat.deckGame === undefined || seat.deckGame === gameFamily(preset)) &&
    (!usesCommanders(preset) ||
      !seat.deckCommanders?.length ||
      sameCard(seat.commanders[0], seat.deckCommanders[0]));
  return {
    profileId: seat.profileId,
    ...(deck ? { deckId: seat.deckId, deckName: seat.deckName } : {}),
  };
}

export function toggleCounter(state: SetupState, counterId: string, on: boolean): SetupState {
  const has = state.enabledCounters.includes(counterId);
  if (has === on) return state;
  return {
    ...state,
    enabledCounters: on
      ? [...state.enabledCounters, counterId]
      : state.enabledCounters.filter((id) => id !== counterId),
  };
}

/** The effective primary start shown in the options step. */
export function effectiveStart(state: SetupState, preset: Preset): number {
  return state.startValue ?? primaryCounter(preset).start;
}

/** Engine seat id for setup seat `index` (matches createGame's default ids). */
export const setupSeatId = (index: number): string => `s${index + 1}`;

/** PRE-013: the seat's effective primary start in the options step. */
export function seatStart(state: SetupState, preset: Preset, index: number): number {
  return state.seats[index]?.start ?? effectiveStart(state, preset);
}

/** PRE-013: the seat's effective primary threshold (undefined when the primary has none). */
/**
 * A-10: a game-wide starting-value picker only makes sense when the start can vary: presets with
 * quick-start values, or counters that don't simply count up from 0 (damage, lore).
 */
export function offersStartPicker(preset: Preset): boolean {
  const primary = primaryCounter(preset);
  return !!preset.quickStartValues?.length || !(primary.start === 0 && primary.direction === "up");
}

export function seatThreshold(
  state: SetupState,
  preset: Preset,
  index: number,
): number | undefined {
  return state.seats[index]?.threshold ?? primaryCounter(preset).threshold?.value;
}

/** Per-seat maps for NewGameConfig (only seats that differ from the game-wide value). */
export function perSeatMaps(
  state: SetupState,
  preset: Preset,
): Pick<NewGameConfig, "perSeatStart" | "perSeatThreshold"> {
  const primary = primaryCounter(preset);
  const chips = perSeatChips(preset);
  const perSeatStart: Record<string, Record<string, number>> = {};
  const perSeatThreshold: Record<string, Record<string, number | null>> = {};
  state.seats.forEach((s, i) => {
    const id = setupSeatId(i);
    if (chips?.start && s.start !== undefined && s.start !== effectiveStart(state, preset))
      perSeatStart[id] = { [primary.id]: s.start };
    if (chips?.threshold && s.threshold !== undefined && s.threshold !== primary.threshold?.value)
      perSeatThreshold[id] = { [primary.id]: s.threshold };
  });
  return {
    ...(Object.keys(perSeatStart).length ? { perSeatStart } : {}),
    ...(Object.keys(perSeatThreshold).length ? { perSeatThreshold } : {}),
  };
}

/** Build the engine config (stored preset defaults fill anything the wizard didn't set). */
export function toNewGameConfig(state: SetupState, preset: Preset): NewGameConfig {
  const primary = primaryCounter(preset);
  const config: NewGameConfig = {
    preset,
    players: state.players,
    layoutId: state.layoutId,
    seats: state.seats.map((s, i) => {
      const seat: NonNullable<NewGameConfig["seats"]>[number] = {
        id: setupSeatId(i),
        name: s.name,
        color: s.color,
      };
      const link = seatLink(s, preset);
      if (link.profileId) seat.profileId = link.profileId;
      if (link.deckId) seat.deckId = link.deckId;
      if (link.deckName) seat.deckName = link.deckName;
      // Somebody else's seat doesn't keep the profile's or the deck's own background.
      const borrowed =
        (s.art?.origin === "deck" && !link.deckId) ||
        (s.art?.origin === "profile" && !link.profileId);
      if (s.art && !borrowed) seat.art = s.art;
      if (s.contrast) seat.contrast = true;
      // Typed for another game type: it waits on the seat until that one is chosen again.
      const commanders = usesCommanders(preset)
        ? s.commanders.map((c) => c.trim()).filter(Boolean)
        : [];
      if (commanders.length) seat.commanders = commanders;
      return seat;
    }),
    options: {
      firstPlayerRule: state.firstPlayerRule,
      // PROF-010: absent = on, so only an "off" (or overriding a stored "off") is written.
      ...(usesCommanders(preset) &&
      (!state.commanderArt || state.defaults?.options?.commanderArt === false)
        ? { commanderArt: state.commanderArt }
        : {}),
      // Any clock mode tracks turns (as TIMER_SET_CONFIG does mid-game).
      ...(state.timer.mode !== "off" ? { turnTracking: true } : {}),
    },
    timer: setupTimer(state),
    enabledCounters: [...state.enabledCounters],
    ...(state.startValue !== null ? { startOverrides: { [primary.id]: state.startValue } } : {}),
    ...perSeatMaps(state, preset),
  };
  return applyPresetDefaults(config, state.defaults);
}

/** §13.1-C: patch the setup clock (time keys are ms). */
export function setTimer(state: SetupState, patch: Partial<TimerConfig>): SetupState {
  const timer = { ...state.timer, ...patch };
  if (patch.seatExtraMs === undefined && "seatExtraMs" in patch) delete timer.seatExtraMs;
  if (patch.match === undefined && "match" in patch) delete timer.match;
  // TMR-060: bank minutes make no sense as per-turn time (and back): start over at the base.
  const reset = patch.mode !== undefined && modeFamily(patch.mode) !== modeFamily(state.timer.mode);
  const seats = reset ? state.seats.map(({ clockExtraMs: _x, ...s }) => s) : state.seats;
  return { ...state, timer, seats };
}

/** TMR-060: one seat's extra starting time (0 = the base time). */
export function setSeatClockExtra(state: SetupState, index: number, ms: number): SetupState {
  return updateSeat(state, index, { clockExtraMs: ms === 0 ? undefined : ms });
}

/**
 * TMR-060: the timer config for the new game (per-seat extras keyed by engine seat id). `match` is
 * always spelled out: without the key the game type's own round timer would come back.
 */
export function setupTimer(state: SetupState): TimerConfig {
  const timer = { ...withoutSeatExtra(state.timer), match: state.timer.match };
  if (state.timer.seatExtraMs === undefined) return timer;
  const extra: Record<string, number> = {};
  state.seats.forEach((s, i) => {
    if (s.clockExtraMs) extra[setupSeatId(i)] = s.clockExtraMs;
  });
  return { ...timer, seatExtraMs: extra };
}

/** Per-seat clock extras are per game: never part of stored defaults. */
export function withoutSeatExtra(timer: TimerConfig): TimerConfig {
  if (!("seatExtraMs" in timer)) return timer;
  const { seatExtraMs: _x, ...rest } = timer;
  return rest;
}

/**
 * PROF-010/ART-008: the "Set seat backgrounds to commanders" value a new game starts with — the
 * stored preset default, else the preset's own default, else on (commander-type presets only).
 */
export function commanderArtDefault(preset: Preset, defaults: PresetDefaults | undefined): boolean {
  return (
    defaults?.options?.commanderArt ??
    preset.defaults.options?.commanderArt ??
    usesCommanders(preset)
  );
}

/** Optional (non-primary) counters the options step can toggle (CTR-001). */
export function optionalCounters(preset: Preset) {
  return preset.counters.filter((c) => !c.isPrimary);
}

/**
 * PRE-013: set one seat's value for a counter in a per-seat map (`perSeatStart` /
 * `perSeatThreshold`); a value equal to `base` removes the entry (and an emptied seat).
 */
export function setPerSeatValue<V extends number | null>(
  map: Readonly<Record<string, Readonly<Record<string, V>>>>,
  seatId: string,
  counterId: string,
  value: NoInfer<V>,
  base: NoInfer<V>,
): Record<string, Record<string, V>> {
  const seat: Record<string, V> = Object.fromEntries(
    Object.entries(map[seatId] ?? {}).filter(([k]) => k !== counterId),
  );
  if (value !== base) seat[counterId] = value;
  const out: Record<string, Record<string, V>> = {};
  for (const [id, values] of Object.entries(map)) if (id !== seatId) out[id] = { ...values };
  if (Object.keys(seat).length) out[seatId] = seat;
  return out;
}
