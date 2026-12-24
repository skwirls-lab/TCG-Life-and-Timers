/**
 * Zod schemas for GameAction (tests, tools). Not part of `@/engine`: the app never validates its own
 * actions, and the board must not carry them (PERF-003). Import from `@/engine/actionSchemas`.
 */
import { z } from "zod";
import {
  ArtRefSchema,
  EliminationCauseSchema,
  GameOptionsSchema,
  SeatInputSchema,
  TimerConfigSchema,
} from "./schemas";
import { BLOCKERS_END_REASONS, PAUSE_REASONS } from "./timer/types";
import type { GameAction, GameOptions } from "./types";

const nonNegInt = () => z.number().int().nonnegative();
const ms = () => z.number().int().nonnegative();
const id = () => z.string().min(1);
const counterIdSchema = z
  .string()
  .min(1)
  .regex(/^[^|]+$/, "counter ids may not contain '|'");
const rotation = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
const metaValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const now = z.number();
const maybeNow = z.number().optional();
const seatId = id();
const optSeat = z.string().optional();

const optionActions = (Object.keys(GameOptionsSchema.shape) as (keyof GameOptions)[]).map((key) =>
  z.object({
    type: z.literal("SET_OPTION"),
    key: z.literal(key),
    value: GameOptionsSchema.shape[key],
    now: maybeNow,
  }),
);

const actionSchemas = [
  z.object({
    type: z.literal("COUNTER_ADD"),
    counterId: counterIdSchema,
    seatId: optSeat,
    sourceSeatId: optSeat,
    sourceIndex: nonNegInt().optional(),
    delta: z.number(),
    now,
  }),
  z.object({
    type: z.literal("COUNTER_SET"),
    counterId: counterIdSchema,
    seatId: optSeat,
    sourceSeatId: optSeat,
    sourceIndex: nonNegInt().optional(),
    value: z.number(),
    now,
  }),
  z.object({
    type: z.literal("BOOL_TOGGLE"),
    counterId: counterIdSchema,
    seatId: optSeat,
    value: z.boolean().optional(),
    now,
  }),
  z.object({ type: z.literal("ENUM_NEXT"), counterId: counterIdSchema, seatId: optSeat, now }),
  z.object({
    type: z.literal("ENUM_SET"),
    counterId: counterIdSchema,
    seatId: optSeat,
    index: nonNegInt(),
    now,
  }),
  z.object({
    type: z.literal("TOKEN_GIVE"),
    counterId: counterIdSchema,
    seatId: z.string().nullable(),
    now,
  }),
  z.object({ type: z.literal("TOKEN_CLEAR"), counterId: counterIdSchema, now }),
  z.object({
    type: z.literal("CMD_DAMAGE_ADD"),
    counterId: counterIdSchema.optional(),
    targetSeatId: seatId,
    sourceSeatId: seatId,
    sourceIndex: nonNegInt(),
    delta: z.number(),
    now,
  }),
  z.object({
    type: z.literal("CMD_TAX_CAST"),
    counterId: counterIdSchema.optional(),
    seatId,
    commanderIndex: nonNegInt(),
    delta: z.number(),
    now,
  }),
  z.object({
    type: z.literal("COUNTER_ENABLE"),
    counterId: counterIdSchema,
    enabled: z.boolean(),
    now: maybeNow,
  }),
  z.object({
    type: z.literal("ELIMINATE"),
    seatId,
    cause: EliminationCauseSchema.optional(),
    now,
  }),
  z.object({ type: z.literal("REVIVE"), seatId, now }),
  z.object({ type: z.literal("CONCEDE"), seatId, now }),
  z.object({ type: z.literal("RESOLVE_PROMPT"), promptId: id(), accept: z.boolean(), now }),
  z.object({ type: z.literal("END_GAME"), winners: z.array(z.string()), now }),
  z.object({ type: z.literal("DRAW"), now }),
  z.object({ type: z.literal("RESET_GAME"), now }),
  z.object({ type: z.literal("SET_FIRST_PLAYER"), seatId, now }),
  z.object({ type: z.literal("START_GAME"), now }),
  z.object({ type: z.literal("PASS_TURN"), now }),
  z.object({
    type: z.literal("LOG_NOTE"),
    kind: z.enum(["dice", "coin", "random", "note"]),
    text: z.string().optional(),
    seatId: optSeat,
    meta: z.record(z.string(), metaValue).optional(),
    now,
  }),
  z.object({ type: z.literal("SEAT_RENAME"), seatId, name: z.string(), now: maybeNow }),
  z.object({
    type: z.literal("SEAT_SET_ART"),
    seatId,
    art: ArtRefSchema.optional(),
    now: maybeNow,
  }),
  z.object({ type: z.literal("SEAT_SET_COLOR"), seatId, color: z.string(), now: maybeNow }),
  z.object({
    type: z.literal("SEAT_SET_COMMANDERS"),
    seatId,
    commanders: z.array(z.string()),
    now: maybeNow,
  }),
  z.object({
    type: z.literal("SEAT_SET_PROFILE"),
    seatId,
    profileId: z.string().optional(),
    deckId: z.string().optional(),
    deckName: z.string().optional(),
    name: z.string().optional(),
    now: maybeNow,
  }),
  z.object({
    type: z.literal("SEAT_SET_ROTATION"),
    seatId,
    rotation: rotation.optional(),
    now: maybeNow,
  }),
  z.object({ type: z.literal("SEAT_SET_CONTRAST"), seatId, contrast: z.boolean(), now: maybeNow }),
  z.object({ type: z.literal("SEAT_REORDER"), order: z.array(z.string()), now }),
  z.object({
    type: z.literal("SEAT_ADD"),
    seat: SeatInputSchema.optional(),
    index: nonNegInt().optional(),
    now,
  }),
  z.object({ type: z.literal("SEAT_REMOVE"), seatId, now }),
  z.object({ type: z.literal("SET_LAYOUT"), layoutId: id(), now: maybeNow }),
  ...optionActions,
  z.object({ type: z.literal("UNDO"), now: maybeNow }),
  z.object({ type: z.literal("REDO"), now: maybeNow }),
  z.object({ type: z.literal("UNDO_TO"), eventId: id(), now: maybeNow }),
  z.object({ type: z.literal("UNDO_ELIMINATION"), seatId, now: maybeNow }),
  z.object({ type: z.literal("TIMER_RESPOND"), seatId, now }),
  z.object({ type: z.literal("TIMER_PASS_BACK"), seatId, now }),
  z.object({ type: z.literal("TIMER_RETURN_TO_ACTIVE"), now }),
  z.object({ type: z.literal("TIMER_PAUSE"), reason: z.enum(PAUSE_REASONS).optional(), now }),
  z.object({ type: z.literal("TIMER_RESUME"), now }),
  z.object({ type: z.literal("TIMER_ADJUST"), seatId, deltaMs: z.number(), now }),
  z.object({ type: z.literal("TIMER_SET"), seatId, bankMs: z.number(), now }),
  z.object({ type: z.literal("TIMER_TIMEOUT"), seatId, now }),
  z.object({ type: z.literal("TIMER_SET_CONFIG"), config: TimerConfigSchema.partial(), now }),
  z.object({
    type: z.literal("TIMER_RESET_CLOCKS"),
    config: TimerConfigSchema.partial().optional(),
    now,
  }),
  z.object({ type: z.literal("TIMER_BLOCKERS_START"), durationMs: ms().optional(), now }),
  z.object({
    type: z.literal("TIMER_BLOCKERS_END"),
    reason: z.enum(BLOCKERS_END_REASONS).optional(),
    now,
  }),
] as const;

/**
 * Any GameAction. The cast is needed because SET_OPTION's per-key value typing is generated
 * from GameOptionsSchema.shape at runtime; the per-key schemas still enforce it.
 */
export const GameActionSchema = z.union(actionSchemas) as unknown as z.ZodType<GameAction>;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Compile-time sync check: every action has a schema. */
export type ActionSchemaChecks = [
  Assert<Same<z.infer<(typeof actionSchemas)[number]>["type"], GameAction["type"]>>,
];
