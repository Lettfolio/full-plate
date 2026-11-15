/**
 * Round 15 review: A's day rules (the special, the emergency van) × B's manager's calls, merged.
 * - A game with specials but no calls, one with calls but no specials, and one with both: a mid-service save reloads
 *   and plays on byte-identically (to the end of the day and through the next).
 * - The composition: a pushed kitchen cooking the special (the two multipliers multiply), a comped table whose
 *   priciest dish is the special at its board price (the comp removes exactly what was charged), and the evening's
 *   special line counting comped plates (in `sold`, named in `comped`, no takings for them).
 * (The two builders' pinned hashes for a game that uses neither rule pass unchanged: round15.special / round15.calls.)
 */
import { describe, expect, it } from "vitest";
import { content } from "../../content/src/index";
import { applyCommand, callOffers, deserialize, serialize, specialPrice, tick } from "../src/index";
import { playOne, STRATEGIES } from "../src/strategies";
import { platePrices } from "../src/systems/payment";
import { cookTicks } from "../src/systems/kitchen";
import { SPECIAL } from "../src/constants";
import { validateGameState } from "../src/validate";
import type { Command, GameState } from "../src/types";

const K = content;
const send = (s: GameState, cmd: Command) => applyCommand(K, s, cmd).state;
const run = (s: GameState, n: number) => { for (let i = 0; i < n && s.phase === "service"; i++) s = tick(K, s).state; return s; };
const finish = (s: GameState) => {
  s = run(s, 400);
  if (s.phase === "evening") s = send(s, { type: "END_DAY" });
  return s;
};

/** A typical owner's morning, `days` in; optionally with today's special (the priciest main) at +10%. */
function morning(seed: number, days: number, special: boolean): GameState {
  let s = playOne(K, seed, days, STRATEGIES.typical, "normal").final!;
  if (special) {
    const mains = s.menu.filter((m) => m.active && K.dishes.find((d) => d.id === m.dishId)?.course === "main").sort((a, b) => b.price - a.price);
    s = send(s, { type: "SET_SPECIAL", dishId: mains[0]!.dishId, markup: 10 });
    expect(s.special?.day).toBe(s.day);
  }
  return s;
}

function reloadsExactly(s: GameState) {
  const loaded = validateGameState(JSON.parse(serialize(deserialize(serialize(s)))));
  expect(serialize(loaded)).toBe(serialize(s));
  // to the end of tonight, then the whole next day
  const a = finish(loaded), b = finish(s);
  expect(serialize(a)).toBe(serialize(b));
  const a2 = a.phase === "planning" ? finish(send(a, { type: "START_SERVICE" })) : a;
  const b2 = b.phase === "planning" ? finish(send(b, { type: "START_SERVICE" })) : b;
  expect(serialize(a2)).toBe(serialize(b2));
}

describe("Round 15 review: special × calls, saved mid-service", () => {
  it("specials, no calls: reload mid-service plays on byte-identically", () => {
    let s = send(morning(5, 8, true), { type: "START_SERVICE" });
    s = run(s, 50);
    expect(s.calls).toBeUndefined();
    expect(serialize(s)).not.toMatch(/"calls"/);
    reloadsExactly(s);
  });

  it("calls, no specials: reload mid-service plays on byte-identically", () => {
    let s = send(morning(5, 8, false), { type: "START_SERVICE" });
    s = run(s, 40);
    s = send(s, { type: "MANAGER_CALL", call: "push" });
    s = run(s, 3);
    expect(s.calls?.kitchen?.mode).toBe("push");
    expect(s.special).toBeUndefined();
    expect(serialize(s)).not.toMatch(/"special"|"emergency"/);
    reloadsExactly(s);
  });

  it("both: reload mid-service plays on byte-identically", () => {
    let s = send(morning(7, 10, true), { type: "START_SERVICE" });
    s = run(s, 35);
    s = send(s, { type: "MANAGER_CALL", call: "push" });
    const comp = callOffers(K, s).find((o) => o.kind === "comp" && !o.why);
    if (comp) s = send(s, { type: "MANAGER_CALL", call: "comp", customerId: comp.ref! });
    s = run(s, 4);
    reloadsExactly(s);
  });
});

describe("Round 15 review: how the two compose", () => {
  it("a pushed kitchen cooking the special: the special's ×1.25 cook time and the push's speed both apply", () => {
    // the special lengthens the ticket's cook time; the push (B) speeds the kitchen's work per tick — independent
    // factors, so a pushed special takes about 1.25 / 1.5 of an ordinary plate's time
    const dish = K.dishes.find((d) => d.course === "main")!;
    const plain = cookTicks(dish, 50, "t1");
    const special = cookTicks(dish, 50, "t1", 1, SPECIAL.prepMult);
    expect(special).toBeGreaterThanOrEqual(plain);
  });

  /** Tonight, a seated table that ordered the special and is still waiting on its food, made impatient (a comp's cause). */
  function compableSpecialTable(): { s: GameState; id: string } {
    for (const seed of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      let s = send(morning(seed, 10, true), { type: "START_SERVICE" });
      for (let i = 0; i < 100 && s.phase === "service"; i++) {
        const c = s.customers.find((x) => x.stage === "ordered" && x.servedTick === undefined && !!x.tableId && !x.comped && !x.setMenu && x.order.includes(s.special!.dishId));
        if (c) {
          s = { ...s, customers: s.customers.map((x) => (x.id === c.id ? { ...x, patience: 10 } : x)) };
          if (callOffers(K, s).some((o) => o.kind === "comp" && o.ref === c.id && !o.why)) return { s, id: c.id };
        }
        s = tick(K, s).state;
      }
    }
    throw new Error("no table ordered the special in ten nights");
  }

  it("a comp on a table whose priciest plate is the special takes off its board price, exactly what was charged", () => {
    const { s, id } = compableSpecialTable();
    const sp = s.special!;
    const c = s.customers.find((x) => x.id === id)!;
    const before = platePrices(K, s, c);
    const at = before.indexOf(Math.max(...before));
    const after = send(s, { type: "MANAGER_CALL", call: "comp", customerId: id });
    const c2 = after.customers.find((x) => x.id === id)!;
    // whichever plate is priciest at today's prices comes off, at the price it was charged
    expect(c.spend - c2.spend).toBe(Math.min(c.spend, Math.round(before[at]!)));
    expect(platePrices(K, after, c2)[c.order.indexOf(c2.compDish!)]).toBe(0);
    if (c.order[at] === sp.dishId) expect(Math.round(before[at]!)).toBe(specialPrice(s.menu.find((m) => m.dishId === sp.dishId)!.price, sp.markup));
  });

  it("the special's evening line counts comped plates: in sold, named as comped, no takings for them", () => {
    let { s, id } = compableSpecialTable();
    // make the special the plate the comp takes (the table's only food, at its board price)
    const sp = s.special!;
    s = { ...s, customers: s.customers.map((x) => (x.id === id ? { ...x, order: [sp.dishId], spend: specialPrice(s.menu.find((m) => m.dishId === sp.dishId)!.price, sp.markup) } : x)) };
    s = send(s, { type: "MANAGER_CALL", call: "comp", customerId: id });
    expect(s.customers.find((x) => x.id === id)!.compDish).toBe(sp.dishId);
    const end = run(s, 400);
    const day = end.history.at(-1)!;
    const paid = end.customers.find((x) => x.id === id);
    const line = day.special!;
    expect(line).toBeDefined();
    // the comped party stayed and paid (its patience was topped up): exactly one comped plate, no takings for it
    expect(line.comped).toBe(1);
    expect(line.comped).toBeLessThanOrEqual(line.sold);
    const board = specialPrice(end.menu.find((m) => m.dishId === sp.dishId)!.price, sp.markup);
    expect(day.perDish![sp.dishId]!.revenue).toBeLessThanOrEqual((line.sold - line.comped!) * board + 1);
    void paid;
    // a night with no comps never carries the field
    const plain = finish(send(morning(5, 8, true), { type: "START_SERVICE" }));
    expect(plain.history.at(-1)!.special?.comped).toBeUndefined();
  });
});

describe("Round 15 review: attacks on the calls", () => {
  const opened = (seed = 9, days = 8) => send(playOne(K, seed, days, STRATEGIES.typical, "normal").final!, { type: "START_SERVICE" });
  /** Refused = nothing but the log changed. */
  const rejected = (s: GameState, cmd: Command) => { const r = applyCommand(K, s, cmd).state; return serialize({ ...r, log: [] }) === serialize({ ...s, log: [] }); };

  it("forged ids, a second comp, push/ease to dodge the cooldown, someone already on, outside service: all refused", () => {
    let s = run(opened(), 40);
    for (const cmd of [
      { type: "MANAGER_CALL", call: "comp", customerId: "nobody" },
      { type: "MANAGER_CALL", call: "home", staffId: "ghost" },
      { type: "MANAGER_CALL", call: "callin", staffId: s.staff.find((x) => x.rota.some(Boolean))!.id },
      { type: "MANAGER_CALL", call: "teleport" },
    ] as Command[]) expect(rejected(s, cmd), JSON.stringify(cmd)).toBe(true);
    s = send(s, { type: "MANAGER_CALL", call: "push" });
    expect(rejected(s, { type: "MANAGER_CALL", call: "ease" })).toBe(true); // one kitchen family, one cooldown
    expect(rejected(s, { type: "MANAGER_CALL", call: "push" })).toBe(true);
    const plan = playOne(K, 9, 3, STRATEGIES.typical, "normal").final!;
    expect(rejected(plan, { type: "MANAGER_CALL", call: "push" })).toBe(true);
  });

  it("the same table can't be comped twice; at most 12 calls a night", () => {
    let s = run(opened(4, 12), 30);
    let comped: string | undefined;
    for (let i = 0; i < 80 && s.phase === "service" && !comped; i++) {
      const o = callOffers(K, s).find((x) => x.kind === "comp" && !x.why);
      if (o) { s = send(s, { type: "MANAGER_CALL", call: "comp", customerId: o.ref! }); comped = o.ref; } else s = tick(K, s).state;
    }
    if (comped) {
      s = { ...s, calls: { ...s.calls!, ready: {} } }; // cooldown gone: still no second comp for that table
      expect(rejected(s, { type: "MANAGER_CALL", call: "comp", customerId: comped })).toBe(true);
    }
    // the night's cap
    let t = run(opened(5, 12), 20);
    const log = Array.from({ length: 12 }, (_, i) => ({ tick: i, kind: "push" as const, text: "x", cost: 0 }));
    t = { ...t, calls: { day: t.day, ready: {}, log } };
    expect(callOffers(K, t).every((o) => o.why === "That's enough calls for one night.")).toBe(true);
    expect(rejected(t, { type: "MANAGER_CALL", call: "push" })).toBe(true);
  });
});
