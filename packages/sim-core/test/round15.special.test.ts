/**
 * Round 15 (A): the day's special and the emergency order — opt-in day rules (src/special.ts).
 *
 * The first block is the proof the brief asks for: a game that never uses them consumes the same RNG and serialises
 * byte-identically to master. The hashes were taken on master `8eb6b8e` (before special.ts existed) with exactly this
 * script; if one changes, an unused rule leaked into the ordinary game.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyCommand, deserialize, runDay, serialize, tick } from "../src/index";
import { EMERGENCY, SPECIAL } from "../src/constants";
import { STRATEGIES, runStrategyDay, setUpMenu, stepper } from "../src/strategies";
import { activeSpecial, emergencyCost, emergencyLeft, emergencyPlan, priceToday, runBefore, specialPrice } from "../src/special";
import { validateGameState } from "../src/validate";
import { newGame } from "../src/newGame";
import { stockQty } from "../src/stock";
import type { GameState } from "../src/types";
import { C, ready, step } from "./helpers";

const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

function played(strat: "typical" | "balanced" | "learner", seed: number, days: number): GameState {
  const districtId = C.districts[seed % C.districts.length]!.id;
  let s = newGame(C, { type: "NEW_GAME", seed, districtId, restaurantName: "Golden", difficulty: "normal" });
  s = setUpMenu(C, s, STRATEGIES[strat], stepper(C));
  for (let d = 0; d < days && s.phase !== "gameover"; d++) s = runStrategyDay(C, s, STRATEGIES[strat]);
  return s;
}

describe("round 15: unused rules change nothing (hashes from master 8eb6b8e)", () => {
  it.each([
    ["typical", 1, "de1bf3328fe32eee"],
    ["typical", 2, "f4a1d13f2a5e93bf"],
    ["balanced", 7, "1b70acf505ef6cf3"],
    ["learner", 1, "6ca7afab1d23c5f6"],
  ] as const)("%s seed %i, 60 days: byte-identical to master", (strat, seed, hash) => {
    const s = played(strat, seed, 60);
    expect(s.special).toBeUndefined();
    expect(s.emergency).toBeUndefined();
    expect(h(serialize(s))).toBe(hash);
  });

  it("mid-service (typical seed 11, day 10, 60 ticks): byte-identical, RNG state included", () => {
    let s = newGame(C, { type: "NEW_GAME", seed: 11, districtId: C.districts[0]!.id, restaurantName: "Golden", difficulty: "normal" });
    s = setUpMenu(C, s, STRATEGIES.typical, stepper(C));
    for (let d = 0; d < 10; d++) s = runStrategyDay(C, s, STRATEGIES.typical);
    s = applyCommand(C, s, { type: "START_SERVICE" }).state;
    for (let i = 0; i < 60; i++) s = tick(C, s).state;
    expect(h(serialize(s))).toBe("cc6fcb0ec52ff15b");
  });

  it("no DayResult carries a special or an emergency line, and no ticket a special flag", () => {
    const s = played("typical", 3, 20);
    expect(s.history.some((d) => d.special || d.emergency)).toBe(false);
    expect(serialize(s)).not.toMatch(/"special"|"emergency"/);
  });
});

describe("round 15: SET_SPECIAL", () => {
  const base = () => ready(4);

  it("names a menu dish for today; refuses dishes off the menu, switched off, or a silly markup; planning only", () => {
    const s = step(base(), { type: "SET_SPECIAL", dishId: "fishchips", markup: 10 });
    expect(s.special).toEqual({ day: s.day, dishId: "fishchips", markup: 10, streak: 1 });
    expect(activeSpecial(s)?.dishId).toBe("fishchips");
    const off = step(base(), { type: "SET_MENU_ITEM", dishId: "soup", active: false });
    for (const [st, cmd] of [
      [base(), { type: "SET_SPECIAL", dishId: "nope" }],
      [off, { type: "SET_SPECIAL", dishId: "soup" }],
      [base(), { type: "SET_SPECIAL", dishId: "burger", markup: 50 }],
      [base(), { type: "SET_SPECIAL", dishId: "burger", markup: 2.5 }],
      [base(), { type: "SET_SPECIAL", dishId: null }],
      [step(base(), { type: "START_SERVICE" }), { type: "SET_SPECIAL", dishId: "burger" }],
    ] as const) {
      const r = applyCommand(C, st, cmd as never);
      expect(r.events.some((e) => e.type === "LOG" && e.entry.kind === "bad")).toBe(true);
      expect(r.state.special).toEqual(st.special);
    }
  });

  it("null clears today's special; switching a dish off on the menu takes it off the board", () => {
    const s = step(base(), { type: "SET_SPECIAL", dishId: "burger" });
    expect(step(s, { type: "SET_SPECIAL", dishId: null }).special).toBeUndefined();
    expect(activeSpecial(step(s, { type: "SET_MENU_ITEM", dishId: "burger", active: false }))).toBeUndefined();
  });

  it("the board price is the menu price + markup to 10p, and guests pay it", () => {
    expect(specialPrice(1245, 10)).toBe(1370);
    expect(specialPrice(1245, 0)).toBe(1245);
    const s = step(base(), { type: "SET_SPECIAL", dishId: "fishchips", markup: 10 });
    const price = s.menu.find((m) => m.dishId === "fishchips")!.price;
    expect(priceToday(s, "fishchips")).toBe(specialPrice(price, 10));
    const night = runDay(C, s).state;
    const line = night.history.at(-1)!;
    expect(line.special?.sold).toBeGreaterThan(0);
    // Takings per plate are the board price.
    expect(line.perDish!.fishchips!.revenue).toBe(line.special!.sold * specialPrice(price, 10));
    expect(night.history.at(-1)!.special!.revenue).toBe(line.perDish!.fishchips!.revenue);
  });

  it("shifts orders toward the special inside its course (more of it, the course's total about the same)", () => {
    let more = 0;
    let mainsWith = 0;
    let mainsWithout = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const plain = runDay(C, ready(seed)).state.history.at(-1)!;
      const sp = runDay(C, step(ready(seed), { type: "SET_SPECIAL", dishId: "steak" })).state.history.at(-1)!;
      more += (sp.perDish!.steak?.sold ?? 0) - (plain.perDish!.steak?.sold ?? 0);
      for (const id of ["burger", "fishchips", "steak"]) {
        mainsWith += sp.perDish![id]?.sold ?? 0;
        mainsWithout += plain.perDish![id]?.sold ?? 0;
      }
    }
    expect(more).toBeGreaterThan(6);
    expect(Math.abs(mainsWith - mainsWithout) / mainsWithout).toBeLessThan(0.15);
  });

  it("special plates are flagged and take longer to cook", () => {
    let s = step(base(), { type: "SET_SPECIAL", dishId: "steak" }, { type: "START_SERVICE" });
    const seen: { special: boolean; ticks: number }[] = [];
    for (let i = 0; i < 80 && s.phase === "service"; i++) {
      s = tick(C, s).state;
      for (const t of s.tickets) if (t.dishId === "steak" && t.chefId && t.ticksRemaining > 0 && t.createdTick === s.tick - 1) seen.push({ special: !!t.special, ticks: t.ticksRemaining });
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x.special)).toBe(true);
    const flagged = s.tickets.filter((t) => t.special);
    expect(flagged.every((t) => t.dishId === "steak")).toBe(true);
    expect(SPECIAL.prepMult).toBeGreaterThan(1);
  });

  it("a run tires and goes stale; the evening says so with a popularity nudge", () => {
    let s = base();
    const boards: string[] = [];
    for (let d = 0; d < 5; d++) {
      s = step(s, { type: "SET_SPECIAL", dishId: "burger" });
      expect(s.special!.streak).toBe(d + 1);
      s = runDay(C, s).state;
      boards.push(s.history.at(-1)!.special!.board);
      if (s.phase === "event") s = step(s, { type: "RESOLVE_EVENT", choiceId: "decline" });
      s = step(s, { type: "END_DAY" });
      s = { ...s, stock: ready(4).stock.map((r) => ({ ...r, oldestDay: s.day, batches: [{ qty: r.qty, day: s.day }] })) };
    }
    expect(boards).toEqual(["fresh", "fresh", "tired", "stale", "stale"]);
    const last = s.history.at(-1)!.special!;
    expect(last.nudge).toBe(SPECIAL.staleNudge);
    // A day without it resets the run.
    expect(runBefore(s, "burger")).toBe(5);
    s = runDay(C, s).state;
    s = s.phase === "event" ? step(s, { type: "RESOLVE_EVENT", choiceId: "decline" }) : step(s, { type: "END_DAY" });
    expect(runBefore(s, "burger")).toBe(0);
  });

  it("a special the larder can't make is marked off and moves nothing", () => {
    let d1 = runDay(C, ready(4)).state;
    d1 = d1.phase === "event" ? step(d1, { type: "RESOLVE_EVENT", choiceId: "decline" }) : step(d1, { type: "END_DAY" });
    const s = step({ ...d1, stock: d1.stock.filter((r) => r.ingredientId !== "fish") }, { type: "SET_SPECIAL", dishId: "fishchips" });
    const line = runDay(C, s).state.history.at(-1)!.special!;
    expect(line.off).toBe(true);
    expect(line.sold).toBe(0);
    expect(line.nudge).toBe(0);
  });
});

describe("round 15: EMERGENCY_ORDER", () => {
  const day1 = (): GameState => {
    let s = runDay(C, ready(9)).state;
    if (s.phase === "event") s = step(s, { type: "RESOLVE_EVENT", choiceId: "decline" });
    else s = step(s, { type: "END_DAY" });
    return s;
  };

  it("arrives now at the premium, counts against the van's room, and is gone from state the next morning", () => {
    const s = day1();
    const before = stockQty(s.stock, "fish");
    const { cost, premium } = emergencyCost(C, s, "fish", 10);
    expect(premium).toBeGreaterThan(0);
    expect(cost - premium).toBeGreaterThan(0);
    expect(premium / (cost - premium)).toBeCloseTo(EMERGENCY.premium, 1);
    const r = step(s, { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 10 });
    expect(r.cash).toBe(s.cash - cost);
    expect(stockQty(r.stock, "fish")).toBeCloseTo(before + 10, 5);
    expect(emergencyLeft(r)).toBe(EMERGENCY.maxPortions - 10);
    const night = runDay(C, r).state;
    expect(night.history.at(-1)!.emergency).toEqual({ qty: 10, cost, premium });
    const next = night.phase === "event" ? step(night, { type: "RESOLVE_EVENT", choiceId: "decline" }) : step(night, { type: "END_DAY" });
    expect(next.emergency).toBeUndefined();
    expect(emergencyLeft(next)).toBe(EMERGENCY.maxPortions);
  });

  it("refuses: over the van's room, before the first service, outside planning, junk quantities", () => {
    const s = day1();
    const full = step(s, { type: "EMERGENCY_ORDER", ingredientId: "potato", qty: EMERGENCY.maxPortions });
    for (const [st, cmd] of [
      [full, { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 1 }],
      [s, { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: EMERGENCY.maxPortions + 1 }],
      [s, { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 0 }],
      [s, { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 1.5 }],
      [s, { type: "EMERGENCY_ORDER", ingredientId: "gold", qty: 1 }],
      [ready(9), { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 1 }],
      [step(s, { type: "START_SERVICE" }), { type: "EMERGENCY_ORDER", ingredientId: "fish", qty: 1 }],
    ] as const) {
      const r = applyCommand(C, st, cmd as never);
      expect(r.state.cash).toBe(st.cash);
      expect(r.state.stock).toEqual(st.stock);
    }
  });

  it("the suggested plan fits the van and only covers what's short", () => {
    const s = day1();
    const empty = { ...s, stock: [] };
    const plan = emergencyPlan(C, empty);
    expect(plan.qty).toBeGreaterThan(0);
    expect(plan.qty).toBeLessThanOrEqual(EMERGENCY.maxPortions);
    const fishOnly = emergencyPlan(C, empty, ["fishchips"]);
    expect(fishOnly.lines.map(([id]) => id).sort()).toEqual(["fish", "flour", "potato"]);
    expect(emergencyPlan(C, step(s, { type: "START_SERVICE" })).qty).toBe(0);
  });
});

describe("round 15: saves", () => {
  it("a state with a special, an emergency and their day lines passes the schema and round-trips", () => {
    let s = runDay(C, ready(9)).state;
    s = s.phase === "event" ? step(s, { type: "RESOLVE_EVENT", choiceId: "decline" }) : step(s, { type: "END_DAY" });
    s = step(s, { type: "SET_SPECIAL", dishId: "burger", markup: 10 }, { type: "EMERGENCY_ORDER", ingredientId: "beef", qty: 5 }, { type: "START_SERVICE" });
    for (let i = 0; i < 40; i++) s = tick(C, s).state;
    expect(s.tickets.some((t) => t.special) || s.history.length > 0).toBe(true);
    const back = validateGameState(JSON.parse(serialize(s)));
    expect(serialize(back)).toBe(serialize(s));
    expect(serialize(deserialize(serialize(s)))).toBe(serialize(s));
    let a = s;
    let b = deserialize(serialize(s));
    for (let i = 0; i < 90 && a.phase === "service"; i++) { a = tick(C, a).state; b = tick(C, b).state; }
    expect(serialize(b)).toBe(serialize(a));
    expect(a.history.at(-1)!.special).toBeDefined();
    expect(validateGameState(JSON.parse(serialize(a))).history.at(-1)!.special).toEqual(a.history.at(-1)!.special);
  });
});
