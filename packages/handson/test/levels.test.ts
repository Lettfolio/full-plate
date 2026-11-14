/**
 * Round 15 (F): skill levels, streaks and the breakdown. The shift before levels is untouched (r13.phone.test's golden
 * scores); here: each level's mechanics, the bounds on what reaches the sim, the five-word misses, and determinism.
 */
import { describe, expect, it } from "vitest";
import { content } from "@full-plate/content";
import { createFixture } from "../src/fixture";
import { createSession, updateSession } from "../src/session";
import { costLine, hash32, LEVEL_RULES, MISS_TEXT, mechanicNow, modFor, tryNext, type ShiftLevel } from "../src/levels";
import { summarise, starBars } from "../src/score";
import type { HandsOnResult, HandsOnSession } from "../src/types";
import { DT, input, press, run, standAt, station } from "./helpers";

const lv = (role: "chef" | "server" | "bar", level: ShiftLevel, seed = 7) => {
  const f = createFixture({ role, seed: 42 });
  return { f, s: createSession(f.state, role, { content, seed, level }) };
};

describe("R15-F: a session without a level is the shift before levels", () => {
  it("no rhythm, no level options, the old carry limits", () => {
    const f = createFixture({ role: "server", seed: 42 });
    const s = createSession(f.state, "server", { content, seed: 7 });
    expect(s.rhythm).toBeUndefined();
    expect(s.opts.level).toBeUndefined();
    expect(s.opts.modSeed).toBeUndefined();
    expect(s.opts.carryLimit).toBe(3);
    expect(mechanicNow(s)).toBeUndefined();
    expect(modFor(s, { id: "k1", dishId: "beef_burger" }, false)).toBeUndefined();
  });

  it("with a level: a rhythm, and the level's trays", () => {
    expect(lv("server", 2).s.opts.carryLimit).toBe(4);
    expect(lv("bar", 2).s.opts.carryLimit).toBe(3);
    expect(lv("bar", 0).s.opts.carryLimit).toBe(2);
    expect(lv("chef", 0).s.rhythm).toEqual({ streak: 0, best: 0, clean: 0, late: 0, mod: 0, drop: 0, timing: 0 });
  });
});

describe("R15-F: mods are a pure function of the session seed and the ticket", () => {
  it("stable, none at Trainee, roughly the level's share at Line and Head", () => {
    for (const level of [0, 1, 2] as const) {
      const { s } = lv("chef", level, 99);
      const ids = Array.from({ length: 2000 }, (_, i) => `k${i}`);
      const n = ids.filter((id) => modFor(s, { id, dishId: "beef_burger" }, false)).length;
      if (level === 0) expect(n).toBe(0);
      else expect(n / ids.length).toBeGreaterThan(LEVEL_RULES[level]!.mods - 0.05), expect(n / ids.length).toBeLessThan(LEVEL_RULES[level]!.mods + 0.05);
      expect(ids.map((id) => modFor(s, { id, dishId: "x" }, false))).toEqual(ids.map((id) => modFor(s, { id, dishId: "x" }, false)));
    }
    // drinks carry a size only behind the bar; food never does there
    const bar = lv("bar", 2).s;
    const sizes = Array.from({ length: 400 }, (_, i) => modFor(bar, { id: `k${i}`, dishId: "lager" }, true)).filter(Boolean);
    expect(sizes.length).toBeGreaterThan(100);
    expect(sizes.every((m) => m!.kind === "size")).toBe(true);
    expect(modFor(bar, { id: "k1", dishId: "beef_burger" }, false)).toBeUndefined();
    expect(hash32("abc")).toBe(hash32("abc"));
  });
});

describe("R15-F: every miss in five words or fewer", () => {
  it("counts the words", () => {
    const texts = Object.values(MISS_TEXT).flatMap((v) => (typeof v === "function" ? [v("onions"), v("cheese"), v("nuts"), v("small"), v("large")] : [v]));
    for (const t of texts) expect(t.split(/\s+/).filter((w) => w !== "—").length, t).toBeLessThanOrEqual(5);
  });
});

/** A chef at Line holding a raw ticket with a "no onions" mod, at the board. */
function chefWithMod(): { s: HandsOnSession; f: ReturnType<typeof createFixture>; ticketId: string } {
  const { f, s: s0 } = lv("chef", 1);
  let s = s0;
  const t = f.state.tickets.find((x) => x.ticksRemaining > 0 && !x.chefId)!;
  s = structuredClone(s);
  s.claimed[t.id] = true;
  s.carrying = { kind: "raw", ticketId: t.id, dishId: t.dishId, mod: { kind: "skip", word: "onions" } };
  s = standAt(s, station(s, "prep"));
  s = run(s, f.state, input(), 2).s;
  return { s, f, ticketId: t.id };
}

/** Steps a chop, pressing whenever `pressAt(cursor, action)` says so (an edge each time). */
function chop(s: HandsOnSession, state: ReturnType<typeof createFixture>["state"], pressAt: (cursor: number, s: HandsOnSession) => boolean): HandsOnSession {
  let held = false;
  ({ s } = press(s, state));
  expect(s.activeAction?.verb).toBe("chop");
  for (let i = 0; i < 200 && s.activeAction?.verb === "chop"; i++) {
    const a = s.activeAction;
    const want: boolean = !held && pressAt(a.t / a.dur, s);
    s = updateSession(s, state, input({ interact: want }), DT).session;
    held = want;
  }
  return s;
}

describe("R15-F: Line chef — the red mark and the garnish", () => {
  it("a mod adds a red mark; letting it pass keeps the dish right", () => {
    const { s: s0, f } = chefWithMod();
    let s = s0;
    expect(s.prompt?.label).toMatch(/no onions/);
    s = chop(s, f.state, (cur, x) => {
      const a = x.activeAction!;
      const i = a.marked!.findIndex((m, k) => m === 0 && k !== a.skip);
      return i >= 0 && cur >= a.marks![i]!;
    });
    expect(s.carrying?.kind).toBe("prepped");
    expect(s.carrying && "wrong" in s.carrying && s.carrying.wrong).toBeFalsy();
  });

  it("chopping the red mark: the dish goes out at 55 % of its execution, and the miss says so in five words", () => {
    const { s: s0, f } = chefWithMod();
    let s = chop(s0, f.state, (cur, x) => { const a = x.activeAction!; return a.marked![a.skip!] === 0 && Math.abs(cur - a.marks![a.skip!]!) < 0.02; });
    expect(s.carrying && "wrong" in s.carrying && s.carrying.wrong).toBe(true);
    expect(s.message?.text).toBe(MISS_TEXT.skip("onions"));
    // a cold dish? go straight to the pass; otherwise cook it first (skip: plate it as prepped if cold)
    const c = s.carrying as Extract<HandsOnSession["carrying"], { kind: "prepped" }>;
    s = structuredClone(s);
    s.carrying = { kind: "cooked", ticketId: c.ticketId, dishId: c.dishId, prep: c.prep, cook: 1, mod: c.mod!, wrong: true };
    s = standAt(s, station(s, "pass"));
    s = run(s, f.state, input(), 2).s;
    ({ s } = press(s, f.state));
    expect(s.activeAction?.verb).toBe("plate");
    expect(s.activeAction?.marks?.length).toBe(1); // the garnish
    const results: HandsOnResult[] = [];
    for (let i = 0; i < 200 && s.activeAction; i++) {
      const a = s.activeAction;
      const want = a.marked?.[0] === 0 && a.t / a.dur >= a.marks![0]!;
      const r = updateSession(s, f.state, input({ interact: want }), DT);
      s = r.session; results.push(...r.results);
      if (want) { const r2 = updateSession(s, f.state, input(), DT); s = r2.session; results.push(...r2.results); }
    }
    const plate = results.find((r) => r.type === "PLATE_COOKED") as Extract<HandsOnResult, { type: "PLATE_COOKED" }>;
    expect(plate).toBeDefined();
    const exec = 0.35 * c.prep + 0.65;
    expect(plate.execution).toBeLessThanOrEqual(Math.round(exec * 0.55 * 100) / 100 + 0.01);
    expect(s.rhythm!.mod).toBe(1);
    expect(s.rhythm!.streak).toBe(0);
  });
});

describe("R15-F: Head chef — the second pan", () => {
  it("grabs two tickets for the same pan, plates both, and a drop costs both", () => {
    for (let fseed = 1; fseed < 60; fseed++) {
      const f = createFixture({ role: "chef", seed: fseed });
      const s0 = createSession(f.state, "chef", { content, seed: 7, level: 2 });
      let s = standAt(s0, station(s0, "fridge"));
      s = run(s, f.state, input(), 2).s;
      if (!(s.prompt?.label ?? "").includes(" + ")) continue;
      let claims: HandsOnResult[] = [];
      ({ s, results: claims } = press(s, f.state));
      const more = run(s, f.state, input(), 40); s = more.s; claims = [...claims, ...more.results];
      expect(claims.filter((r) => r.type === "TICKET_CLAIMED")).toHaveLength(2);
      expect(s.carrying && "also" in s.carrying && s.carrying.also).toBeTruthy();
      expect(mechanicNow(s)).toBe("pair");
      // plate both straight away (as if cooked): two plates out
      const c = s.carrying as Extract<HandsOnSession["carrying"], { kind: "raw" }>;
      let p = structuredClone(s);
      p.carrying = { kind: "cooked", ticketId: c.ticketId, dishId: c.dishId, prep: 1, cook: 1, also: c.also! };
      p = standAt(p, station(p, "pass"));
      p = run(p, f.state, input(), 2).s;
      ({ s: p } = press(p, f.state));
      const plated = run(p, f.state, input(), 120).results.filter((r) => r.type === "PLATE_COOKED");
      expect(plated).toHaveLength(2);
      // bin it instead: Q twice — both dishes' food
      let r = updateSession(s, f.state, input({ cancel: true }), DT); s = r.session;
      s = updateSession(s, f.state, input(), DT).session;
      r = updateSession(s, f.state, input({ cancel: true }), DT); s = r.session;
      const drop = r.results.find((x) => x.type === "DROPPED") as Extract<HandsOnResult, { type: "DROPPED" }>;
      const cost = (id: string) => s.dishes[id]!.cost;
      expect(drop.cost).toBe(Math.round((cost(c.dishId) + cost(c.also!.dishId)) * 0.6));
      expect(s.carrying).toBeUndefined();
      expect(s.rhythm!.drop).toBe(1);
      return;
    }
    throw new Error("no fixture opened with two tickets for one pan");
  });
});

describe("R15-F: Line/Head server — the allergy plate travels alone", () => {
  it("with empty hands only the allergy plate comes off the pass; on a tray it's crossed (no speed bonus, a wrong mod)", () => {
    // find a session seed where the plate up on the pass carries the allergy mod
    for (let seed = 1; seed < 400; seed++) {
      const { f, s: s0 } = lv("server", 2, seed);
      const up = f.state.tickets.find((t) => t.ticksRemaining <= 0);
      if (!up || !modFor(s0, up, false)) continue;
      // a tray already in hand: the pickup crosses it
      let s = structuredClone(s0);
      const other = f.state.tickets.find((t) => t.id !== up.id && t.customerId !== up.customerId)!;
      s.carrying = { kind: "plates", plates: [{ ticketId: other.id, dishId: other.dishId, customerId: other.customerId, readyAt: 0 }] };
      s.picked[other.id] = true;
      s = standAt(s, station(s, "pass"));
      s = run(s, f.state, input(), 2).s;
      expect(s.prompt?.label).toMatch(/allergy! Better alone/);
      ({ s } = press(s, f.state));
      s = run(s, f.state, input(), 40).s;
      const tray = (s.carrying as Extract<HandsOnSession["carrying"], { kind: "plates" }>).plates;
      expect(tray.find((p) => p.ticketId === up.id)?.crossed).toBe(true);
      // empty hands: alone
      let e = standAt(s0, station(s0, "pass"));
      e = run(e, f.state, input(), 2).s;
      ({ s: e } = press(e, f.state));
      e = run(e, f.state, input(), 40).s;
      const alone = (e.carrying as Extract<HandsOnSession["carrying"], { kind: "plates" }>).plates;
      expect(alone.map((p) => p.ticketId)).toEqual([up.id]);
      expect(alone[0]!.crossed).toBeUndefined();
      expect(mechanicNow(e)).toBe("allergy");
      return;
    }
    throw new Error("no seed put an allergy plate on the pass");
  });
});

describe("R15-F: Head bar — a layered pour", () => {
  it("pours to line 1, waits, tops up to line 2, and averages the two", () => {
    for (let seed = 1; seed < 400; seed++) {
      const { f, s: s0 } = lv("bar", 2, seed);
      let s = standAt(s0, station(s0, "bar"));
      s = run(s, f.state, input(), 2).s;
      if (!/two lines/.test(s.prompt?.label ?? "")) continue;
      s = updateSession(s, f.state, input({ interact: true }), DT).session;
      expect(s.activeAction?.line2).toBeDefined();
      expect(mechanicNow(s)).toBe("layer");
      while (s.activeAction && s.activeAction.t / s.activeAction.dur < s.activeAction.line!) s = updateSession(s, f.state, input({ interact: true }), DT).session;
      s = updateSession(s, f.state, input(), DT).session;
      expect(s.activeAction?.stage).toBe(1);
      const held = s.activeAction!.t;
      s = run(s, f.state, input(), 30).s; // waiting: the level holds
      expect(s.activeAction!.t).toBeCloseTo(held, 5);
      s = updateSession(s, f.state, input({ interact: true }), DT).session;
      expect(s.activeAction?.stage).toBe(2);
      const results: HandsOnResult[] = [];
      while (s.activeAction && s.activeAction.t / s.activeAction.dur < s.activeAction.line2!) { const r = updateSession(s, f.state, input({ interact: true }), DT); s = r.session; results.push(...r.results); }
      const r = updateSession(s, f.state, input(), DT); results.push(...r.results); s = r.session;
      const poured = results.find((x) => x.type === "PLATE_COOKED") as Extract<HandsOnResult, { type: "PLATE_COOKED" }>;
      expect(poured.execution).toBeGreaterThan(0.85);
      expect(s.rhythm!.clean + s.rhythm!.late).toBe(1);
      return;
    }
    throw new Error("no layered pour found");
  });

  it("never topped up: it goes out after the wait, a timing miss", () => {
    for (let seed = 1; seed < 400; seed++) {
      const { f, s: s0 } = lv("bar", 2, seed);
      let s = standAt(s0, station(s0, "bar"));
      s = run(s, f.state, input(), 2).s;
      if (!/two lines/.test(s.prompt?.label ?? "")) continue;
      s = updateSession(s, f.state, input({ interact: true }), DT).session;
      while (s.activeAction && s.activeAction.t / s.activeAction.dur < s.activeAction.line!) s = updateSession(s, f.state, input({ interact: true }), DT).session;
      const { s: out, results } = run(s, f.state, input(), 60 * 3);
      expect(results.some((x) => x.type === "PLATE_COOKED")).toBe(true);
      expect(out.rhythm!.timing + out.rhythm!.late).toBe(1);
      return;
    }
    throw new Error("no layered pour found");
  });
});

describe("R15-F: the breakdown and the one thing to try", () => {
  it("names what cost points and picks the worst", () => {
    const b = { level: 1 as const, clean: 4, best: 3, late: 2, mod: 1, drop: 1, timing: 0 };
    expect(costLine(b)).toBe("2 late · 1 wrong mod · 1 dropped");
    expect(tryNext(b, "chef", "fallback")).toMatch(/oldest first/);
    expect(tryNext({ ...b, mod: 3 }, "server", "fallback")).toMatch(/Allergy plates travel alone/);
    expect(tryNext({ ...b, late: 0, mod: 0, drop: 0, timing: 2 }, "bar", "fallback")).toBe("fallback");
    expect(tryNext({ ...b, late: 0, mod: 0, drop: 0 }, "bar", "x")).toMatch(/Try Head next/);
    expect(costLine({ ...b, late: 0, mod: 0, drop: 0 })).toBe("nothing — a clean shift");
  });

  it("the summary carries the level and the breakdown; the star bars scale; without a level nothing changes", () => {
    const { s } = lv("chef", 2);
    const sum = summarise(s);
    expect(sum.level).toBe(2);
    expect(sum.breakdown).toMatchObject({ level: 2, clean: 0 });
    expect(sum.lines.map((l) => l.label)).toEqual(expect.arrayContaining(["Best streak", "What cost you"]));
    expect(starBars(s)[1]).toBeGreaterThan(650);
    const f = createFixture({ role: "chef", seed: 42 });
    const old = summarise(createSession(f.state, "chef", { content, seed: 7 }));
    expect(old.level).toBeUndefined();
    expect(old.breakdown).toBeUndefined();
    expect(old.lines.map((l) => l.label)).not.toContain("What cost you");
  });
});
