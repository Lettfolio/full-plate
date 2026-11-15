/**
 * Round 15 (F): determinism at every level. A scripted player (the hint-following bot, fixed seeds, the R13 golden
 * script with a level) scores exactly the numbers below, drawing or not; and the bot's recorded input sequence,
 * replayed into a fresh session with no bot, gives the same session byte for byte.
 */
import { describe, expect, it } from "vitest";
import { content } from "@full-plate/content";
import { botInput } from "../src/bot";
import { advanceFixture, applyResults, createFixture } from "../src/fixture";
import { summarise } from "../src/score";
import { createSession, updateSession } from "../src/session";
import { LEVEL_RULES, type ShiftLevel } from "../src/levels";
import type { HandsOnInput, HandsOnRole, HandsOnResult } from "../src/types";

function play(role: HandsOnRole, level: ShiftLevel, inputs?: HandsOnInput[]) {
  let f = createFixture({ role, seed: 23, busy: LEVEL_RULES[level]!.busy[role] });
  let s = createSession(f.state, role, { content, seed: 9, shiftSeconds: 90, level });
  const rec: HandsOnInput[] = [];
  const results: HandsOnResult[] = [];
  let maxQ = 0;
  for (let i = 0; i < 90 * 60 + 5; i++) {
    const inp = inputs ? inputs[i]! : botInput(s, f.state, 0.7, 0.8);
    rec.push(inp);
    const r = updateSession(s, f.state, inp, 1 / 60);
    s = r.session;
    results.push(...r.results);
    for (const x of r.results) if (x.type === "PLATE_COOKED") maxQ = Math.max(maxQ, x.quality / (s.dishes[f.state.tickets.find((t) => t.id === x.ticketId)?.dishId ?? ""]?.ceiling ?? 100));
    f = applyResults(f, r.results);
    if (!s.shift?.over) f = advanceFixture(f, 1 / 60);
  }
  const sum = summarise(s);
  return {
    golden: { points: s.score.points, plates: sum.plates, served: sum.served, payments: sum.payments, stars: sum.stars, results: results.length, cash: f.state.cash, best: s.rhythm!.best, clean: s.rhythm!.clean },
    json: JSON.stringify(s), rec, results, maxQ,
  };
}

/** Taken on this branch when levels were added (the shift without a level keeps r13.phone.test's numbers). */
const GOLDEN: Record<string, ReturnType<typeof play>["golden"]> = {
  "chef:0": {"points":467,"plates":6,"served":0,"payments":0,"stars":1,"results":13,"cash":457295,"best":5,"clean":5},
  "chef:1": {"points":436,"plates":6,"served":0,"payments":0,"stars":1,"results":12,"cash":457295,"best":5,"clean":5},
  "chef:2": {"points":462,"plates":7,"served":0,"payments":0,"stars":1,"results":14,"cash":457295,"best":3,"clean":4},
  "server:0": {"points":403,"plates":0,"served":10,"payments":3,"stars":1,"results":17,"cash":452689,"best":6,"clean":6},
  "server:1": {"points":672,"plates":0,"served":11,"payments":5,"stars":2,"results":16,"cash":462695,"best":9,"clean":9},
  "server:2": {"points":663,"plates":0,"served":11,"payments":5,"stars":1,"results":16,"cash":462695,"best":9,"clean":9},
  "bar:0": {"points":703,"plates":4,"served":3,"payments":8,"stars":2,"results":17,"cash":466795,"best":7,"clean":7},
  "bar:1": {"points":695,"plates":4,"served":3,"payments":8,"stars":2,"results":17,"cash":466795,"best":7,"clean":7},
  "bar:2": {"points":717,"plates":5,"served":3,"payments":8,"stars":2,"results":17,"cash":466585,"best":4,"clean":7},
};

describe("R15-F: golden scores per role × level", () => {
  for (const role of ["chef", "server", "bar"] as const) for (const level of [0, 1, 2] as const) {
    it(`${role} at level ${level}: pinned, and a recorded input sequence replays to the same session`, () => {
      const a = play(role, level);
      expect(a.golden).toEqual(GOLDEN[`${role}:${level}`]);
      const b = play(role, level, a.rec);
      expect(b.json).toBe(a.json);
      expect(b.results).toEqual(a.results);
      // bounded: never above the dish's ceiling; speed bonuses 0..1
      expect(a.maxQ).toBeLessThanOrEqual(1);
      for (const r of a.results) if ("speedBonus" in r) { expect(r.speedBonus).toBeGreaterThanOrEqual(0); expect(r.speedBonus).toBeLessThanOrEqual(1); }
    });
  }
});
