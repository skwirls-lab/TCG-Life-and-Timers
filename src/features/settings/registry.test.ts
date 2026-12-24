import { describe, expect, it } from "vitest";
import { createGame, seededRng, type Preset } from "@/engine";
import { hasKey } from "@/lib/i18n";
import { getBuiltInPreset, listBuiltInPresets } from "@/presets";
import { defaultAppSettings } from "@/state/settingsStore";
import { draftFromDefaults, draftFromGame } from "./draft";
import {
  AVAILABLE_ROUTES,
  SECTIONS,
  allSettings,
  hasPerSeatOverrides,
  HOLD_SPEEDS,
  isAdvanced,
  getSetting,
  registerSettings,
  searchSettings,
  settingSubtitle,
  settingTitle,
  thresholdSourceList,
  unregisterSettings,
  visibleSettings,
  type SettingsContext,
} from "./registry";
import "@/features/timer/timerSettings"; // section C, as on the page

const commander = getBuiltInPreset("mtg.commander")!;
const constructed = getBuiltInPreset("mtg.constructed")!;
const brawl = getBuiltInPreset("mtg.brawl")!;

function ctxFor(preset: Preset, opts: { game?: boolean; pro?: boolean } = {}): SettingsContext {
  const game = opts.game ? createGame({ preset }, seededRng(1), 1) : null;
  return {
    preset,
    game,
    draft: game ? draftFromGame(game) : draftFromDefaults(preset, undefined),
    app: defaultAppSettings(),
    env: { haptics: true, fullscreen: true, standalone: false },
    can: () => opts.pro ?? false,
    version: "1.2.3",
    signedIn: false,
  };
}

const rows = (ctx: SettingsContext) => SECTIONS.flatMap((s) => visibleSettings(s, ctx));
const ids = (ctx: SettingsContext) => rows(ctx).map((r) => r.id);
const withApp = (ctx: SettingsContext, app: Partial<SettingsContext["app"]>): SettingsContext => ({
  ...ctx,
  app: { ...ctx.app, ...app },
});

describe("settings registry", () => {
  // @req SET-010 @req ARCH-003
  it("shows commander rows only for presets with commander damage / partners", () => {
    const cmd = ids(ctxFor(commander));
    expect(cmd).toEqual(
      expect.arrayContaining(["commanderDamageLifeLoss", "partnersAllowed", "commanderArt"]),
    );
    const con = ids(ctxFor(constructed));
    expect(con).not.toContain("commanderDamageLifeLoss");
    expect(con).not.toContain("partnersAllowed");
    expect(con).not.toContain("commanderArt");
    const br = ids(ctxFor(brawl));
    expect(br).toContain("partnersAllowed");
    expect(br).not.toContain("commanderDamageLifeLoss");
  });

  // @req SET-010
  it("hides preset-irrelevant rows (calculator, first-turn reminder) for MTG", () => {
    const cmd = ids(ctxFor(commander));
    expect(cmd).not.toContain("tapForCalculator");
    expect(cmd).not.toContain("firstTurnReminder");
    expect(cmd).not.toContain("perSeatStart");
    const calc: Preset = {
      ...constructed,
      capabilities: [...constructed.capabilities, "calculator", "firstTurnReminder"],
    };
    expect(ids(ctxFor(calc))).toEqual(
      expect.arrayContaining(["tapForCalculator", "firstTurnReminder"]),
    );
  });

  it("shows game-only rows (seats) only with an active game", () => {
    expect(ids(ctxFor(commander))).not.toContain("seats");
    expect(ids(ctxFor(commander, { game: true }))).toContain("seats");
    const archenemy = getBuiltInPreset("mtg.archenemy")!;
    expect(ids(ctxFor(archenemy, { game: true }))).toContain("perSeatStart");
  });

  it("hides the Players row when the preset has a fixed player count", () => {
    expect(ids(ctxFor(getBuiltInPreset("mtg.limited")!))).not.toContain("players");
  });

  // @req SET-015 @req SET-034
  it("gives every row a title and subtitle with existing i18n keys", () => {
    for (const preset of listBuiltInPresets({ includeHidden: true })) {
      const ctx = ctxFor(preset, { game: true });
      for (const def of allSettings()) {
        expect(hasKey(def.titleKey), def.titleKey).toBe(true);
        expect(hasKey(def.subtitleKey), def.subtitleKey).toBe(true);
        if (def.helpKey) expect(hasKey(def.helpKey)).toBe(true);
        expect(settingTitle(def, ctx)).not.toMatch(/\{\w+\}/);
        expect(settingSubtitle(def, ctx).length).toBeGreaterThan(3);
        expect(settingSubtitle(def, ctx), def.id).not.toMatch(/\{\w+\}/);
        const c = def.control;
        if (c.kind === "action") expect(hasKey(`shell.settings.action.${c.action}`)).toBe(true);
        if (c.kind === "select" || c.kind === "thumbnails") {
          for (const o of c.options(ctx)) expect(o.label).not.toMatch(/^(shell|timer)\./);
        }
      }
    }
  });

  // @req SET-001
  it("mirrors app-setting defaults and writes app patches", () => {
    const app = defaultAppSettings() as unknown as Record<string, unknown>;
    for (const def of allSettings().filter((d) => d.scope === "app" && d.default !== undefined)) {
      if (def.id.startsWith("sounds.") || def.id === "holdSpeed") continue;
      expect(def.default, def.id).toEqual(app[def.id]);
    }
    const ctx = ctxFor(commander);
    expect(getSetting("cardLayout")!.set!(ctx, "nameOnly")).toEqual({
      kind: "app",
      patch: { cardLayout: "nameOnly" },
    });
    expect(getSetting("sounds.volume")!.get!(ctx)).toBe(80);
    expect(getSetting("sounds.volume")!.set!(ctx, 50)).toEqual({
      kind: "app",
      patch: { sounds: { volume: 0.5 } },
    });
  });

  // @req SET-011 @req GAME-013
  it("marks structural game rows and writes game drafts", () => {
    for (const id of ["preset", "players", "startValue", "thresholds", "counters"]) {
      expect(getSetting(id)!.structural, id).toBe(true);
    }
    for (const id of ["layout", "autoKO", "firstPlayerRule", "turnOrder"]) {
      expect(getSetting(id)!.structural ?? false, id).toBe(false);
    }
    const ctx = ctxFor(commander, { game: true });
    const start = getSetting("startValue")!;
    expect(start.get!(ctx)).toBe(40);
    const change = start.set!(ctx, 30);
    expect(change.kind === "game" && change.draft.startOverrides).toEqual({ "mtg.life": 30 });
    const back = start.set!(
      { ...ctx, draft: { ...ctx.draft, startOverrides: { "mtg.life": 30 } } },
      40,
    );
    expect(back.kind === "game" && back.draft.startOverrides).toEqual({});
    const ko = getSetting("autoKO")!.set!(ctx, "prompt");
    expect(ko.kind === "game" && ko.draft.options.autoKO).toBe("prompt");
    expect(settingTitle(start, ctx)).toBe("Starting Life");
  });

  // @req LAY-001 @req PAY-001
  it("locks 7 and 8 players without Pro", () => {
    const c = getSetting("players")!.control;
    if (c.kind !== "select") throw new Error("players is a select");
    const free = c.options(ctxFor(commander));
    expect(free.filter((o) => o.locked).map((o) => o.label)).toEqual(["7 (Pro)", "8 (Pro)"]);
    expect(c.options(ctxFor(commander, { pro: true })).some((o) => o.locked)).toBe(false);
  });

  it("builds the Auto-KO subtitle from the preset thresholds", () => {
    expect(thresholdSourceList(commander)).toBe("life, poison, or commander damage");
    expect(settingSubtitle(getSetting("autoKO")!, ctxFor(commander))).toContain(
      "life, poison, or commander damage",
    );
    expect(thresholdSourceList(constructed)).toBe("life or poison");
  });

  it("moves device rows this device can't do under Advanced and says why", () => {
    const ctx = {
      ...ctxFor(commander),
      env: { haptics: false, fullscreen: false, standalone: true },
    };
    expect(getSetting("haptics")!.disabledIf!(ctx)).toBe("shell.settings.badge.unsupported");
    expect(getSetting("hideSystemBars")!.disabledIf!(ctx)).toBe(
      "shell.settings.badge.installForFullscreen",
    );
    for (const id of ["haptics", "hideSystemBars"]) {
      expect(isAdvanced(getSetting(id)!, ctx), id).toBe(true);
      expect(isAdvanced(getSetting(id)!, ctxFor(commander)), id).toBe(false);
    }
    expect(ids(ctx)).not.toContain("install");
    // @req ART-023 @req ART-005 My images (G) and About & credits (H) link to their pages
    expect(getSetting("myImages")!.disabledIf!(ctx)).toBeNull();
    expect(getSetting("myImages")!.control).toEqual({ kind: "link", href: "/images" });
    expect(getSetting("aboutCredits")!.section).toBe("H");
    expect(getSetting("aboutCredits")!.control).toEqual({ kind: "link", href: "/about" });
    expect(getSetting("aboutCredits")!.disabledIf!(ctx)).toBeNull();
    expect(settingSubtitle(getSetting("aboutCredits")!, ctx)).toContain("1.2.3");
    // @req CUS-001 G-row entry points to the builder, account and feedback pages
    expect(getSetting("myPresets")!.disabledIf!(ctx)).toBeNull();
    expect(getSetting("myPresets")!.control).toEqual({ kind: "link", href: "/builder" });
    expect(getSetting("signIn")!.control).toEqual({ kind: "link", href: "/account" });
    expect(getSetting("exportData")!.control).toEqual({ kind: "link", href: "/account#backup" });
    // @req AUTH-004 @req AUTH-005 These open their panel on the Account page.
    for (const [id, panel] of [
      ["removeData", "remove-data"],
      ["deleteAccount", "delete-account"],
    ] as const) {
      expect(getSetting(id)!.control).toEqual({ kind: "link", href: `/account#${panel}` });
      expect(getSetting(id)!.disabledIf!(ctx)).toBeNull();
    }
    expect(getSetting("feedback")!.control).toEqual({ kind: "link", href: "/feedback" });
    expect(AVAILABLE_ROUTES).toEqual(expect.arrayContaining(["/builder", "/account", "/feedback"]));
  });

  it("lets other modules register and replace rows", () => {
    const before = visibleSettings("C", ctxFor(commander)).map((r) => r.id);
    expect(before).toEqual(["timer.mode", "timer.match"]);
    registerSettings([
      {
        id: "timer.test",
        scope: "game",
        section: "C",
        control: { kind: "toggle" },
        titleKey: "shell.settings.layout.title",
        subtitleKey: "shell.settings.layout.subtitle",
      },
    ]);
    expect(ids(ctxFor(commander))).toContain("timer.test");
    registerSettings([
      { ...getSetting("timer.test")!, subtitleKey: "shell.settings.players.subtitle" },
    ]);
    const c = visibleSettings("C", ctxFor(commander));
    expect(c.map((r) => r.id)).toEqual([...before, "timer.test"]);
    expect(c.at(-1)!.subtitleKey).toBe("shell.settings.players.subtitle");
    unregisterSettings(["timer.test"]);
    expect(visibleSettings("C", ctxFor(commander)).map((r) => r.id)).toEqual(before);
  });
});

describe("a short page (owner review 4.5)", () => {
  // @req SET-001
  it("shows about half the old rows at first; everything else is one tap away", () => {
    const ctx = ctxFor(commander);
    const shown = rows(ctx).filter((r) => !isAdvanced(r, ctx));
    expect(shown.length).toBeLessThanOrEqual(32); // 64 before
    for (const section of SECTIONS) {
      expect(
        visibleSettings(section, ctx).some((r) => !isAdvanced(r, ctx)),
        section,
      ).toBe(true);
    }
  });

  it("offers nothing that isn't built, can't be changed, or is only a copy of Home", () => {
    const all = allSettings().map((r) => r.id);
    for (const id of [
      "planechase",
      "archenemy",
      "bounty",
      "language",
      "holdAmount",
      "diceAnimations",
      "holdDelayMs",
      "holdRepeat",
      "profiles",
      "history",
      "support",
      "diagnostics",
      "about",
    ])
      expect(all, id).not.toContain(id);
  });

  it("brings a retired setting back while its stored value isn't the default", () => {
    const ctx = ctxFor(commander);
    expect(ids(ctx)).not.toContain("bubbleMs");
    expect(ids(ctx)).not.toContain("colorizeMiniGrids");
    const odd = withApp(ctx, { bubbleMs: 4000, colorizeMiniGrids: false });
    expect(ids(odd)).toEqual(expect.arrayContaining(["bubbleMs", "colorizeMiniGrids"]));
    const bubble = getSetting("bubbleMs")!;
    expect(isAdvanced(bubble, odd)).toBe(true);
    if (bubble.control.kind !== "select") throw new Error("select expected");
    expect(bubble.control.options(odd).map((o) => o.value)).toContain(4000);
    expect(bubble.set!(odd, 2000)).toEqual({ kind: "app", patch: { bubbleMs: 2000 } });
    const timer = { ...ctx.draft.timer, mode: "bank" as const, showTenths: false };
    expect(ids({ ...ctx, draft: { ...ctx.draft, timer } })).toContain("timer.showTenths");
  });

  it("Hold speed sets the delay and the repeat together, and keeps an older pair", () => {
    const row = getSetting("holdSpeed")!;
    const ctx = ctxFor(commander);
    expect(row.get!(ctx)).toBe("normal");
    expect(row.set!(ctx, "fast")).toEqual({ kind: "app", patch: HOLD_SPEEDS.fast });
    expect(row.get!(withApp(ctx, HOLD_SPEEDS.fast))).toBe("fast");
    const old = withApp(ctx, { holdDelayMs: 1000, holdRepeat: "fast" });
    expect(row.get!(old)).toBe("custom");
    if (row.control.kind !== "select") throw new Error("select expected");
    expect(row.control.options(old).map((o) => o.value)).toContain("custom");
    expect(row.control.options(ctx).map((o) => o.value)).not.toContain("custom");
    expect(row.set!(old, "custom")).toEqual({ kind: "app", patch: {} });
  });

  it("Reduce motion covers the dice; dice turned off on their own stay off until changed", () => {
    const row = getSetting("reduceMotion")!;
    const ctx = ctxFor(commander);
    expect(row.get!(ctx)).toBe("system");
    expect(row.set!(ctx, "always")).toEqual({
      kind: "app",
      patch: { reduceMotion: "always", diceAnimations: false },
    });
    expect(row.set!(ctx, "system")).toEqual({
      kind: "app",
      patch: { reduceMotion: "system", diceAnimations: true },
    });
    expect(row.get!(withApp(ctx, { reduceMotion: "always", diceAnimations: false }))).toBe(
      "always",
    );
    expect(row.get!(withApp(ctx, { diceAnimations: false }))).toBe("dice");
  });
});

describe("settings search", () => {
  const found = (q: string, ctx = ctxFor(commander)) =>
    searchSettings(q, ctx).rows.map((r) => r.id);

  it("finds rows by title, subtitle, choice or section, advanced ones too", () => {
    expect(found("theme")).toEqual(["theme"]);
    expect(found("DARK")).toEqual(["theme"]);
    expect(found("camera")).toEqual(["cameraMode"]); // advanced
    expect(found("commander damage")).toContain("commanderDamageLifeLoss");
    expect(found("volume")).toEqual(["sounds.volume"]);
    expect(found("vibrat")).toEqual(["haptics"]);
    // Words that aren't on the row ("sleep", the old names).
    expect(found("sleep")).toEqual(["keepAwake"]);
    expect(found("haptic")).toEqual(["haptics"]);
    expect(found("")).toEqual([]);
    expect(found("zzz")).toEqual([]);
  });

  it("says when a clock setting only shows with a clock on", () => {
    const ctx = ctxFor(commander);
    expect(searchSettings("low-time", ctx)).toEqual({ rows: [], needsClock: true });
    const timer = { ...ctx.draft.timer, mode: "bank" as const };
    const on = { ...ctx, draft: { ...ctx.draft, timer } };
    expect(searchSettings("low-time", on).rows.map((r) => r.id)).toEqual(["timer.warnings"]);
    expect(searchSettings("low-time", on).needsClock).toBe(false);
    expect(searchSettings("theme", ctx).needsClock).toBe(false);
  });
});

describe("per-seat overrides row (PRE-013)", () => {
  // @req PRE-013 @req GAME-013
  it("shows Per-player starting values for perSeatStart / perSeatOverride presets", () => {
    const swu = getBuiltInPreset("swu.premier")!;
    const op = getBuiltInPreset("onepiece.standard")!;
    expect(hasPerSeatOverrides(swu)).toBe(true);
    expect(hasPerSeatOverrides(op)).toBe(true);
    expect(hasPerSeatOverrides(commander)).toBe(false);
    const row = getSetting("perSeatStart")!;
    const game = createGame({ preset: swu, players: 2 }, seededRng(1), 1);
    const ctx = ctxFor(swu);
    expect(row.visibleIf!(swu, game, ctx)).toBe(true);
    expect(row.visibleIf!(swu, null, ctx)).toBe(false);
    expect(row.visibleIf!(commander, game, ctx)).toBe(false);
  });
});
