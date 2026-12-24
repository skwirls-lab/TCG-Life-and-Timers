import { describe, expect, it, vi } from "vitest";
import { createGame, reduce, seededRng, type Game } from "@/engine";
import { applyEdit, buildRecord, hydrateRecord } from "@/lib/records";
import { getBuiltInPreset } from "@/presets";
import { CARD_H, CARD_W, drawCard, fitText, rowLayout, withAlpha } from "./draw";
import { cardFileName, cardFromGame, cardFromRecord, cardText } from "./model";
import { canSend, sendCard } from "./share";

const T0 = Date.UTC(2026, 11, 24, 12);

function played(): Game {
  const rng = seededRng(1);
  let g = createGame(
    {
      preset: getBuiltInPreset("mtg.commander")!,
      players: 3,
      seats: [
        { id: "s1", name: "Dana", color: "#112233", commanders: ["Krenko, Mob Boss"] },
        { id: "s2", name: "Josh", deckName: "Elves", art: { kind: "scryfall", value: "secret" } },
        { id: "s3", name: "Kim" },
      ],
    },
    rng,
    T0,
  );
  const step = (a: object, min: number) => {
    g = reduce(g, { ...a, now: T0 + min * 60_000 } as never, { rng });
  };
  step({ type: "COUNTER_ADD", counterId: "mtg.life", seatId: "s1", delta: -17 }, 5);
  step({ type: "COUNTER_ADD", counterId: "mtg.life", seatId: "s3", delta: -40 }, 10);
  step({ type: "COUNTER_ADD", counterId: "mtg.life", seatId: "s2", delta: -43 }, 20);
  return g;
}

describe("result card (owner review, feature 9)", () => {
  it("says who won with what, everybody's final life, the game, its length and date", () => {
    const card = cardFromGame(played(), T0 + 21 * 60_000);
    expect(card).toMatchObject({
      label: "Winner",
      headline: "Dana",
      subline: "Krenko, Mob Boss",
      tint: "#112233",
      gameType: "Commander",
      counter: "Life",
      facts: ["20 min", "Dec 24, 2026"],
    });
    expect(card.players).toMatchObject([
      { name: "Dana", value: 23, winner: true, out: false },
      { name: "Josh", deck: "Elves", value: -3, winner: false, out: true },
      { name: "Kim", deck: "", value: 0, out: true },
    ]);
    // Colours only: no card art or photos (artist credit and licence).
    expect(JSON.stringify(card)).not.toContain("secret");
    expect(cardText(card)).toContain(
      "Winner: Dana (Krenko, Mob Boss). Commander. Dana 23, Josh -3",
    );
    expect(cardFileName(T0)).toBe("tcgtempo-result-2026-12-24.png");
  });

  it("draws, shared wins, corrected and synced games", () => {
    const record = buildRecord(played(), { now: T0 + 1e6, decision: { kind: "auto" } });
    const draw = cardFromRecord(applyEdit(record, { winners: [], outcome: "draw" }, T0));
    expect(draw).toMatchObject({ label: "Result", headline: "Draw", subline: "", tint: null });
    const two = cardFromRecord(applyEdit(record, { winners: ["s1", "s3"] }, T0));
    expect(two).toMatchObject({ label: "Winners", headline: "Dana & Kim", subline: "" });
    const fixed = cardFromRecord(applyEdit(record, { names: { s1: "Bob" } }, T0));
    expect(fixed.headline).toBe("Bob");
    // From another device without the snapshot: names and result, no made-up zeros.
    const { id, presetId, game, startedAt, endedAt, durationMs, seats } = record;
    const bare = cardFromRecord(
      hydrateRecord({ id, presetId, game, startedAt, endedAt, durationMs, seats }),
    );
    expect(bare.headline).toBe("Dana");
    expect(bare.players.every((p) => p.value === null)).toBe(true);
  });

  it("fits long names: smaller first, then shortened", () => {
    const measure = (text: string, size: number) => text.length * size * 0.5;
    expect(fitText("Dana", 500, { max: 100, min: 50 }, measure)).toEqual({
      text: "Dana",
      size: 100,
    });
    expect(fitText("Alexandria", 400, { max: 100, min: 50 }, measure).size).toBe(80);
    const long = fitText("Alexandria the Great", 300, { max: 100, min: 50 }, measure);
    expect(long.size).toBe(50);
    expect(long.text).toMatch(/^Alexandria.*…$/);
    expect(measure(long.text, 50)).toBeLessThanOrEqual(300);
  });

  it("two to eight players fit between the headline and the footer", () => {
    for (let n = 1; n <= 8; n++) {
      const l = rowLayout(n, 580);
      expect(l.row * n).toBeLessThanOrEqual(580);
      expect(l.name + l.deck).toBeLessThan(l.row);
    }
  });

  it("draws every player inside the picture", () => {
    const texts: { text: string; x: number; y: number }[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k) => {
        if (k === "measureText")
          return (text: string) => ({
            width: text.length * parseFloat(String(o.font).split(" ")[1]!) * 0.5,
          });
        if (k === "createRadialGradient") return () => ({ addColorStop: () => {} });
        if (k === "fillText")
          return (text: string, x: number, y: number) => void texts.push({ text, x, y });
        return k in o ? o[k as string] : () => {};
      },
      set: (o, k, v) => ((o[k as string] = v), true),
    });
    vi.stubGlobal("Path2D", function Path2D() {});
    drawCard(ctx as never, cardFromGame(played(), T0 + 21 * 60_000), "sans-serif");
    vi.unstubAllGlobals();
    for (const name of ["Dana", "Josh", "Kim", "−3", "tcgtempo.app", "Commander"])
      expect(
        texts.map((t) => t.text),
        name,
      ).toContain(name);
    for (const { x, y } of texts) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(CARD_W);
      expect(y).toBeLessThan(CARD_H);
    }
    expect(withAlpha("#ff8000", 0.5)).toBe("rgba(255,128,0,0.5)");
    expect(withAlpha("red", 0.5)).toBe("red");
  });
});

describe("sending the card", () => {
  const file = new File(["x"], "card.png", { type: "image/png" });

  it("only offers Share where pictures can be shared", () => {
    expect(canSend(file, {})).toBe(false);
    expect(canSend(file, { share: vi.fn() })).toBe(false);
    expect(canSend(file, { share: vi.fn(), canShare: () => false })).toBe(false);
    expect(canSend(file, { share: vi.fn(), canShare: () => true })).toBe(true);
  });

  it("shares the file; closing the share sheet is no failure", async () => {
    const share = vi.fn(async () => {});
    expect(await sendCard(file, "Title", { share })).toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file], title: "Title" });
    const abort = Object.assign(new Error("closed"), { name: "AbortError" });
    expect(await sendCard(file, "T", { share: () => Promise.reject(abort) })).toBe("cancelled");
    expect(await sendCard(file, "T", { share: () => Promise.reject(new Error("x")) })).toBe(
      "failed",
    );
  });
});
