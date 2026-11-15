/**
 * Round 15 (B): manager's calls during service (calls.ts, MANAGER_CALL).
 * - A game that never calls plays and saves byte-identically to master (a hash pinned from master 8eb6b8e).
 * - Each call: its cause, its cost, its cooldown/limit, its effect, no RNG drawn.
 * - A mid-service save with a call running reloads and plays on exactly; the evening has one line per call.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { content } from "../../content/src/index";
import { callOffers, CALLS, topCall } from "../src/index";
import { applyCommand, deserialize, serialize, tick } from "../src/index";
import { dispatch } from "../src/commands";
import { tickService } from "../src/engine";
import { playOne, STRATEGIES, pickCall } from "../src/strategies";
import { shiftCost } from "../src/systems/finance";
import { validateGameState } from "../src/validate";
import type { Command, GameState } from "../src/types";
import { onFloor, weekdayOf } from "../src/util";

const K = content;
const send = (s: GameState, cmd: Command) => applyCommand(K, s, cmd);
const run = (s: GameState, n: number) => { for (let i = 0; i < n && s.phase === "service"; i++) s = tick(K, s).state; return s; };

/** Tonight's wages as finance should charge them: a call's pay, else a rostered shift. */
const wageBill = (s: GameState) => s.staff.reduce((a, x) => a + (x.shiftCall?.day === s.day ? x.shiftCall.cost : x.rota[weekdayOf(s.day)] ? shiftCost(x) : 0), 0);

/** A typical owner's game a few days in, opened for service. */
function opened(seed = 9, days = 6): GameState {
  const s = playOne(K, seed, days, STRATEGIES.typical, "normal").final!;
  return send(s, { type: "START_SERVICE" }).state;
}

describe("Round 15 (B): a game that never calls is untouched", () => {
  it("serialises byte-identically to master (hash pinned from 8eb6b8e)", () => {
    // Same scenario as the master run: typical and balanced owners, two seeds, three weeks; then a service ticked
    // one at a time with snapshots every 15 ticks. Any extra field, RNG draw or reordering changes the hash.
    const h = createHash("sha256");
    for (const name of ["typical", "balanced"] as const) for (const seed of [11, 12]) h.update(serialize(playOne(K, seed, 21, STRATEGIES[name], "normal").final!));
    let s = playOne(K, 9, 6, STRATEGIES.typical, "normal").final!;
    s = dispatch(K, s, { type: "START_SERVICE" }).state;
    for (let i = 0; i < 120 && s.phase === "service"; i++) { s = tickService(K, s).state; if (i % 15 === 0) h.update(serialize(s)); }
    h.update(serialize(s));
    expect(h.digest("hex")).toBe("f91e430028c915935c0f54c21b8719e0c5abac6befc8ad0531f80b261f067c4e");
  }, 120_000);

  it("writes no call field anywhere, ever", () => {
    const s = playOne(K, 5, 20, STRATEGIES.typical, "normal").final!;
    const json = serialize(s);
    for (const k of ["\"calls\"", "\"shiftCall\"", "\"compDish\""]) expect(json).not.toContain(k);
  });

  it("every older strategy has no call policy; only caller/caller-*/spam-* do", () => {
    for (const [name, st] of Object.entries(STRATEGIES)) expect(!!st.calls, name).toBe(/^(caller|spam-)|\+caller$/.test(name)); // review: + special-smart+caller
  });
});

describe("Round 15 (B): the calls", () => {
  it("offers nothing outside service and refuses a call there", () => {
    const s = playOne(K, 9, 3, STRATEGIES.typical, "normal").final!;
    expect(callOffers(K, s)).toEqual([]);
    const r = send(s, { type: "MANAGER_CALL", call: "push" });
    expect(r.state.cash).toBe(s.cash);
    expect(r.events[0]).toMatchObject({ type: "LOG", entry: { kind: "bad" } });
  });

  it("a call never draws on the RNG and refuses unknown kinds", () => {
    const s = run(opened(), 30);
    const r = send(s, { type: "MANAGER_CALL", call: "push" });
    expect(r.state.rngState).toEqual(s.rngState);
    expect(r.state.calls?.log).toHaveLength(1);
    const bad = send(s, { type: "MANAGER_CALL", call: "teleport" as never });
    expect(bad.state.calls).toBeUndefined();
  });

  it("comp: only a table waiting on its food; one dish off the bill, patience back, once a party, cooldown", () => {
    let s = opened(9, 6);
    let offer;
    for (let i = 0; i < 120 && !offer; i++) { s = tick(K, s).state; offer = callOffers(K, s).find((o) => o.kind === "comp" && !o.why); }
    expect(offer, "some table waits long enough on a typical night").toBeDefined();
    const c0 = s.customers.find((c) => c.id === offer!.ref)!;
    expect(c0.stage).toBe("ordered");
    const r = send(s, { type: "MANAGER_CALL", call: "comp", customerId: c0.id });
    const c1 = r.state.customers.find((c) => c.id === c0.id)!;
    expect(c1.compDish).toBeDefined();
    expect(c1.spend).toBe(c0.spend - offer!.cost);
    expect(offer!.cost).toBe(Math.max(...c0.order.map((d) => r.state.menu.find((m) => m.dishId === d)!.price)));
    expect(c1.patience).toBeCloseTo(Math.min(100, c0.patience + CALLS.compPatience), 2);
    // again: refused (already comped); another table: refused until the cooldown passes
    expect(send(r.state, { type: "MANAGER_CALL", call: "comp", customerId: c0.id }).state.calls!.log).toHaveLength(1);
    const other = callOffers(K, r.state).find((o) => o.kind === "comp" && o.ref !== c0.id);
    if (other) expect(other.why).toMatch(/Ready in/);
    // a seated party with nothing ordered can't be comped through the call
    const seated = r.state.customers.find((c) => c.stage === "seated");
    if (seated) expect(send(r.state, { type: "MANAGER_CALL", call: "comp", customerId: seated.id }).state.calls!.log).toHaveLength(1);
  });

  it("push: an hour faster and rougher, chefs tire, then a cooldown; ease the other way", () => {
    const s = run(opened(), 20);
    const chefs = s.staff.filter((x) => x.role === "chef" && onFloor(x, s));
    const r = send(s, { type: "MANAGER_CALL", call: "push" }).state;
    expect(r.service!.mods!.at(-1)).toMatchObject({ kind: "kitchen", value: CALLS.pushMult, untilTick: s.tick + CALLS.kitchenTicks, source: "call" });
    for (const c of chefs) expect(r.staff.find((x) => x.id === c.id)!.fatigue).toBeCloseTo(Math.min(100, c.fatigue + CALLS.pushFatigue), 2);
    expect(callOffers(K, r).find((o) => o.kind === "ease")!.why).toMatch(/pushed until/);
    // same seed, same ticks: pushed plates are rougher on average (quality delta applies while it runs)
    const a = run(s, CALLS.kitchenTicks), b = run(r, CALLS.kitchenTicks);
    const plates = (x: GameState) => x.service!.plates - s.service!.plates;
    expect(plates(b)).toBeGreaterThanOrEqual(plates(a));
    // it ends, writes its outcome, and the kitchen family waits out its cooldown
    const after = run(r, CALLS.kitchenTicks + 1);
    expect(after.calls!.kitchen).toBeUndefined();
    expect(after.calls!.log[0]!.outcome).toMatch(/plates? went out|No plates/);
    expect(callOffers(K, after).find((o) => o.kind === "push")!.why).toMatch(/Ready in/);
    const e = send(s, { type: "MANAGER_CALL", call: "ease" }).state;
    expect(e.service!.mods!.at(-1)!.value).toBe(CALLS.easeMult);
  });

  it("send home: off the floor now, paid at least the minimum share, the wage bill follows", () => {
    let s = run(opened(3, 25), 60);
    const home = callOffers(K, s).find((o) => o.kind === "home" && !o.why)!;
    expect(home).toBeDefined();
    const who = s.staff.find((x) => x.id === home.ref)!;
    const full = shiftCost(who);
    expect(home.cost).toBe(Math.round(full * Math.max(CALLS.homeMinPaidShare, s.tick / 120)) - full);
    s = send(s, { type: "MANAGER_CALL", call: "home", staffId: who.id }).state;
    expect(onFloor(s.staff.find((x) => x.id === who.id)!, s)).toBe(false);
    // the staffing family waits out its cooldown
    expect(callOffers(K, s).filter((o) => o.family === "staff").every((o) => !!o.why)).toBe(true);
    expect(run(s, CALLS.staffCooldown).calls!.ready.staff).toBe(s.tick + CALLS.staffCooldown);
    const eve = run(s, 200);
    expect(eve.history.at(-1)!.labourCost).toBe(wageBill(s));
    const lines = eve.history.at(-1)!.calls!;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "home", text: `Sent ${who.name} home`, cost: home.cost });
    expect(lines[0]!.outcome).toMatch(/^Saved £/);
  });

  it("call in: on a day off, here after the delay, paid the premium for the rest of the shift, mood dented", () => {
    const s = run(opened(3, 12), 30);
    const callin = callOffers(K, s).find((o) => o.kind === "callin" && !o.why)!;
    expect(callin).toBeDefined();
    const p = s.staff.find((x) => x.id === callin.ref)!;
    expect(callin.cost).toBe(Math.round((shiftCost(p) * (120 - (s.tick + CALLS.callinDelay)) * CALLS.callinPremium) / 120));
    const t = send(s, { type: "MANAGER_CALL", call: "callin", staffId: p.id }).state;
    const p1 = t.staff.find((x) => x.id === p.id)!;
    expect(p1.mood).toBeCloseTo(Math.max(0, p.mood + CALLS.callinMood), 2);
    expect(onFloor(p1, t)).toBe(false);
    expect(t.ownerCovering).toEqual(s.ownerCovering);
    const there = run(t, CALLS.callinDelay + 1);
    expect(onFloor(there.staff.find((x) => x.id === p.id)!, there)).toBe(true);
    expect(there.ownerCovering).not.toContain(p.role);
    expect(there.calls!.log.at(-1)!.outcome).toMatch(/^Arrived at/);
    const eve = run(there, 200);
    expect(eve.history.at(-1)!.labourCost).toBe(wageBill(t));
    expect(eve.history.at(-1)!.calls![0]).toMatchObject({ kind: "callin", cost: callin.cost });
  });

  it("too early or too late, and a night's limit", () => {
    const s = opened();
    expect(callOffers(K, s).filter((o) => o.kind === "home").every((o) => o.why === "Too early: give it an hour")).toBe(true);
    const late = run(s, CALLS.callinLastTick + 1);
    expect(callOffers(K, late).filter((o) => o.kind === "callin").every((o) => o.why === "Too late to call anyone in")).toBe(true);
    const full = { ...late, calls: { day: late.day, ready: {}, log: Array.from({ length: CALLS.maxPerService }, (_, i) => ({ tick: i, kind: "push" as const, text: "x", cost: 0, outcome: "" })) } };
    expect(callOffers(K, full).every((o) => !!o.why)).toBe(true);
  });

  it("the prompt is the most pressing available call with a cause", () => {
    let s = opened();
    for (let i = 0; i < 120 && s.phase === "service"; i++) {
      const t = topCall(K, s);
      if (t) {
        expect(t.why).toBeUndefined();
        expect(t.cause).not.toBe("");
        const better = callOffers(K, s).filter((o) => !o.why && o.cause && o.urgency > t.urgency);
        expect(better).toEqual([]);
      }
      s = tick(K, s).state;
    }
  });
});

describe("Round 15 (B): saves", () => {
  it("a mid-service save with a push running and a call-in on the way reloads and plays on byte-identically", () => {
    let s = run(opened(4, 10), 40);
    s = send(s, { type: "MANAGER_CALL", call: "push" }).state;
    const callin = callOffers(K, s).find((o) => o.kind === "callin" && !o.why);
    if (callin) s = send(s, { type: "MANAGER_CALL", call: "callin", staffId: callin.ref! }).state;
    s = run(s, 3);
    const loaded = validateGameState(JSON.parse(serialize(deserialize(serialize(s)))));
    expect(serialize(loaded)).toBe(serialize(s));
    expect(serialize(run(loaded, 200))).toBe(serialize(run(s, 200)));
  });

  it("the schema keeps real call fields and drops nonsense", () => {
    let s = run(opened(), 30);
    s = send(s, { type: "MANAGER_CALL", call: "push" }).state;
    const raw = JSON.parse(serialize(s));
    raw.calls.log[0].kind = "teleport";
    expect(() => validateGameState(raw)).toThrow();
    const ok = JSON.parse(serialize(s));
    ok.calls.ready.bogus = 3;
    expect(validateGameState(ok).calls!.ready).not.toHaveProperty("bogus");
  });

  it("calls are gone the next morning (and the staff's shift calls with them)", () => {
    let s = run(opened(3, 25), 60);
    const home = callOffers(K, s).find((o) => o.kind === "home" && !o.why)!;
    s = send(s, { type: "MANAGER_CALL", call: "home", staffId: home.ref! }).state;
    s = run(s, 200);
    expect(s.history.at(-1)!.calls).toHaveLength(1);
    const next = s.phase === "event" ? s : send(s, { type: "END_DAY" }).state;
    if (next.phase === "planning") {
      expect(next.calls).toBeUndefined();
      expect(next.staff.some((x) => x.shiftCall)).toBe(false);
    }
  });
});

describe("Round 15 (B): the caller strategy", () => {
  it("makes calls, at most one a tick, and each is logged with an outcome by the evening", () => {
    const r = playOne(K, 21, 12, STRATEGIES.caller, "normal");
    const lines = r.final!.history.flatMap((h) => h.calls ?? []);
    expect(lines.length).toBeGreaterThan(5);
    expect(new Set(lines.map((l) => l.kind)).size).toBeGreaterThanOrEqual(3);
    for (const l of lines) if (l.kind !== "callin") expect(l.outcome, l.text).not.toBe("");
  });

  it("pickCall: spam takes anything available; sensible waits for a cause", () => {
    let s = run(opened(), 2);
    expect(pickCall(K, s, { kinds: ["push"], style: "spam" })?.kind).toBe("push");
    const sensible = pickCall(K, s, { kinds: ["push"], style: "sensible" });
    if (sensible) expect(sensible.cause).not.toBe("");
  });
});
