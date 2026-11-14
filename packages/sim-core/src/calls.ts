/**
 * Round 15 (B): the manager's calls during service — MANAGER_CALL.
 *
 *   comp    a table that has waited too long for its food: one dish comes off their bill (the priciest), they get
 *           patience back and a few satisfaction points. Cost: that dish's price. Once a party; a short cooldown.
 *   push    the kitchen runs faster for an hour (×CALLS.pushMult); plates are rougher and the chefs more tired.
 *   ease    the kitchen slows for an hour (×CALLS.easeMult); plates are better and the chefs rest a little.
 *   home    send someone on the floor home early: their pay stops (at least CALLS.homeMinPaidShare of a shift).
 *   callin  call someone in on their day off: they arrive CALLS.callinDelay ticks later and are paid the rest of the
 *           shift × CALLS.callinPremium; their mood takes a dent.
 *
 * Opt-in and invisible when unused: nothing here runs, and nothing is written, until the first call of a service
 * creates `GameState.calls`. No call draws on the RNG; its effects flow through the normal systems (the kitchen's
 * speed mod, patience, who is on the floor, the bill, the wage bill). `callOffers` is what the screen and the `caller`
 * strategy read: every call that could be made now, with its cause on the floor, its cost and why it is unavailable.
 */
import { CALLS } from "./constants";
import { formatPence } from "./money";
import { shiftCost } from "./systems/finance";
import { platePrices } from "./systems/payment";
import { refreshFloor, type SystemResult } from "./systems/system";
import type {
  CallFamily, CallKind, CallLine, CallRecord, CallsState, Command, ContentPack, Customer, GameState, Pence, SimEvent, Staff,
} from "./types";
import { MINUTES_PER_TICK, SERVICE_TICKS } from "./types";
import { clamp, findDish, logEvent, mapIfChanged, onFloor, round2, tallyOf, worksToday } from "./util";


export const CALL_KINDS: readonly CallKind[] = ["comp", "push", "ease", "home", "callin"];
export const familyOf = (k: CallKind): CallFamily => (k === "comp" ? "comp" : k === "push" || k === "ease" ? "kitchen" : "staff");
const COOLDOWN: Record<CallFamily, number> = { comp: CALLS.compCooldown, kitchen: CALLS.kitchenTicks + CALLS.kitchenCooldown, staff: CALLS.staffCooldown };

/** "18:35" for a service tick (the sim's own clock words; the game has the same in lib/calendar). */
export function clockOf(tick: number): string {
  const m = 12 * 60 + Math.round(tick) * MINUTES_PER_TICK;
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
const mins = (ticks: number) => `${Math.max(1, Math.round(ticks)) * MINUTES_PER_TICK} min`;
const money = (p: number) => formatPence(p, { trim: true });
const pct = (x: number) => `${Math.round(Math.abs(x - 1) * 100)}%`;

/** Today's calls (a fresh record when none were made yet today). */
export function callsOf(state: GameState): CallsState {
  const c = state.calls;
  return c && c.day === state.day ? c : { day: state.day, ready: {}, log: [] };
}

/** Ticks until a family can be used again (0 = now). */
export function readyIn(state: GameState, fam: CallFamily): number {
  return Math.max(0, (callsOf(state).ready[fam] ?? 0) - state.tick);
}

/** The person's shift call, if it is today's. */
export const shiftCallOf = (s: Staff, day: number): Staff["shiftCall"] => (s.shiftCall && s.shiftCall.day === day ? s.shiftCall : undefined);

/** Plate-quality points from a push or ease in progress (0 when none: the kitchen reads this). */
export function callQualityDelta(state: GameState): number {
  const k = state.calls?.kitchen;
  if (!k || state.calls!.day !== state.day || state.tick >= k.until) return 0;
  return k.mode === "push" ? CALLS.pushQuality : CALLS.easeQuality;
}

// ── the floor's causes ──
const tableNo = (state: GameState, c: Customer): number => state.tables.findIndex((t) => t.id === c.tableId) + 1;
const isFood = (content: ContentPack, dishId: string): boolean => findDish(content, dishId)?.course !== "drink";
const foodOnRail = (content: ContentPack, state: GameState): number => state.tickets.filter((t) => !t.atPass && isFood(content, t.dishId)).length;
/** Food orders no cook has picked up yet: the kitchen is the hold-up. */
const waitingForCook = (content: ContentPack, state: GameState): number => state.tickets.filter((t) => !t.atPass && t.chefId === undefined && isFood(content, t.dishId)).length;
const queueParties = (state: GameState): number => state.customers.filter((c) => c.stage === "queue").length;
/** Waiting on food: ordered, not every plate out, never comped. */
const waitingOnFood = (c: Customer): boolean => c.stage === "ordered" && c.servedTick === undefined && !c.comped && c.compDish === undefined && !!c.tableId;
const waitedTicks = (state: GameState, c: Customer): number => state.tick - (c.stageTick ?? c.arrivedTick);
const compCause = (state: GameState, c: Customer): boolean =>
  waitingOnFood(c) && (waitedTicks(state, c) >= CALLS.compWaitTicks || c.patience < CALLS.compPatienceBelow);

/** The plate a comp takes off the bill: the priciest in their order (index into `order`, and its price). */
function compPick(content: ContentPack, state: GameState, c: Customer): { index: number; price: number } | undefined {
  const prices = platePrices(content, state, c);
  let best: { index: number; price: number } | undefined;
  prices.forEach((p, index) => { if (!best || p > best.price) best = { index, price: Math.round(p) }; });
  return best && best.price > 0 ? best : undefined;
}

const roleWord: Record<Staff["role"], string> = { chef: "chef", server: "server", bar: "bar", porter: "porter", manager: "manager" };

export interface CallOffer {
  kind: CallKind;
  family: CallFamily;
  /** customerId (comp) or staffId (home/callin). */
  ref?: string;
  /** For markers: the table a comp is about. */
  tableId?: string;
  /** Button words, e.g. "Comp Table 3's Lasagne". */
  label: string;
  /** Why now, as seen on the floor ("Waiting 35 min for food"); empty when there is no reason to. */
  cause: string;
  /** Pence: positive = costs, negative = saves. */
  cost: Pence;
  /** The cost in words, shown before she commits. */
  costText: string;
  /** Why it can't be made right now (cooldown, too late…); absent = available. */
  why?: string;
  /** How pressing the cause is (0 = none); the screen prompts the top one and the caller strategy reads it. */
  urgency: number;
}

/**
 * Every call that could be made now: comp for each table with a reason to, push and ease, home for each person on
 * the floor, call-in for each person off today. Empty outside service.
 */
export function callOffers(content: ContentPack, state: GameState): CallOffer[] {
  if (state.phase !== "service") return [];
  const calls = callsOf(state);
  const out: CallOffer[] = [];
  const full = calls.log.length >= CALLS.maxPerService ? "That's enough calls for one night." : undefined;
  const wait = (fam: CallFamily) => {
    const n = readyIn(state, fam);
    return full ?? (n > 0 ? `Ready in ${mins(n)}` : undefined);
  };
  // comp
  const compWhy = wait("comp");
  for (const c of state.customers) {
    if (!compCause(state, c)) continue;
    const pick = compPick(content, state, c);
    if (!pick) continue;
    const dish = findDish(content, c.order[pick.index]!)?.name ?? "dish";
    const waited = waitedTicks(state, c);
    out.push({
      kind: "comp", family: "comp", ref: c.id, ...(c.tableId ? { tableId: c.tableId } : {}),
      label: `Comp Table ${tableNo(state, c)}'s ${dish}`,
      cause: `Table ${tableNo(state, c)} has waited ${mins(waited)} for food (patience ${Math.round(c.patience)})`,
      cost: pick.price,
      costText: `${money(pick.price)} off their bill; they'll wait longer and rate it kinder`,
      ...(compWhy ? { why: compWhy } : {}),
      urgency: Math.round(100 - c.patience + waited),
    });
  }
  // kitchen
  const k = calls.kitchen && state.tick < calls.kitchen.until ? calls.kitchen : undefined;
  const kWhy = k ? `The kitchen is ${k.mode === "push" ? "pushed" : "easing off"} until ${clockOf(k.until)}` : wait("kitchen");
  const rail = foodOnRail(content, state);
  const queued = waitingForCook(content, state);
  const queue = queueParties(state);
  const chefs = state.staff.filter((s) => s.role === "chef" && onFloor(s, state));
  const tired = chefs.reduce((m, s) => Math.max(m, s.fatigue), 0);
  out.push({
    kind: "push", family: "kitchen", label: "Push the kitchen",
    cause: queued >= CALLS.pushQueued ? `${queued} orders waiting for a free cook` : "",
    cost: 0,
    costText: `Plates ${pct(CALLS.pushMult)} faster for an hour, but rougher (quality ${CALLS.pushQuality}) and the chefs tire`,
    ...(kWhy ? { why: kWhy } : {}),
    urgency: queued >= CALLS.pushQueued ? queued * 10 : 0,
  });
  const easeCause = rail <= CALLS.easeTickets && queue === 0 && tired >= CALLS.easeFatigueFrom;
  out.push({
    kind: "ease", family: "kitchen", label: "Ease off the kitchen",
    cause: easeCause ? `Quiet kitchen, tired chefs (fatigue ${Math.round(tired)})` : "",
    cost: 0,
    costText: `Plates ${pct(CALLS.easeMult)} slower for an hour, but better (quality +${CALLS.easeQuality}) and the chefs get a breather`,
    ...(kWhy ? { why: kWhy } : {}),
    urgency: easeCause ? 15 : 0,
  });
  // staffing
  const sWhy = wait("staff");
  const busy = queue > 0 || rail > 2;
  for (const s of state.staff) {
    if (!onFloor(s, state) || shiftCallOf(s, state.day) || state.handsOn?.staffId === s.id) continue;
    const full = shiftCost(s);
    const pay = Math.round(full * Math.max(CALLS.homeMinPaidShare, state.tick / SERVICE_TICKS));
    const left = state.staff.filter((x) => x !== s && x.role === s.role && onFloor(x, state)).length;
    const owner = left === 0 && (s.role === "chef" || s.role === "server");
    const time = state.tick < CALLS.homeFirstTick ? "Too early: give it an hour" : state.tick > CALLS.homeLastTick ? "Too late to save anything" : undefined;
    out.push({
      kind: "home", family: "staff", ref: s.id, label: `Send ${s.name} home`,
      cause: !busy && left > 0 ? "Quiet floor: nobody queueing" : "",
      cost: pay - full,
      costText: `Saves ${money(full - pay)} in wages; ${owner ? `you'll ${s.role === "chef" ? "cook" : "serve"} yourself from now` : left ? `${left} ${roleWord[s.role]}${left === 1 ? "" : "s"} left on` : `no ${roleWord[s.role]} left on`}`,
      ...((time ?? sWhy) ? { why: (time ?? sWhy)! } : {}),
      urgency: !busy && left > 0 && state.tick >= 72 ? 20 : 0,
    });
  }
  for (const s of state.staff) {
    if (worksToday(s, state.day) || s.trainingDay === state.day || shiftCallOf(s, state.day)) continue;
    const at = state.tick + CALLS.callinDelay;
    const pay = Math.round((shiftCost(s) * Math.max(0, SERVICE_TICKS - at) * CALLS.callinPremium) / SERVICE_TICKS);
    const cause = queue >= CALLS.callinQueue ? `${queue} parties queueing outside` : queued >= CALLS.callinQueued ? `${queued} orders waiting for a free cook` : "";
    out.push({
      kind: "callin", family: "staff", ref: s.id, label: `Call ${s.name} in`,
      cause,
      cost: pay,
      costText: `${money(pay)} (time and a half); here at ${clockOf(at)}; it's their day off`,
      ...(state.tick > CALLS.callinLastTick ? { why: "Too late to call anyone in" } : sWhy ? { why: sWhy } : {}),
      urgency: cause ? queue * 12 + queued : 0,
    });
  }
  return out;
}

/** The one call worth a prompt right now: the most pressing available offer with a cause on the floor. */
export function topCall(content: ContentPack, state: GameState): CallOffer | undefined {
  let best: CallOffer | undefined;
  for (const o of callOffers(content, state)) if (!o.why && o.cause && o.urgency > 0 && (!best || o.urgency > best.urgency)) best = o;
  return best;
}

// ── making a call ──
type Call = Extract<Command, { type: "MANAGER_CALL" }>;
export type CallApplied = { state: GameState; text: string; kind: "info" | "good" | "money" } | { error: string };

function withCall(state: GameState, fam: CallFamily, rec: CallRecord, patch: Partial<CallsState> = {}): GameState {
  const c = callsOf(state);
  return { ...state, calls: { ...c, ...patch, ready: { ...c.ready, [fam]: state.tick + COOLDOWN[fam] }, log: [...c.log, rec] } };
}

export function applyCall(content: ContentPack, state: GameState, cmd: Call): CallApplied {
  if (!CALL_KINDS.includes(cmd.call)) return { error: "That isn't a call a manager can make." };
  const offers = callOffers(content, state);
  const want = cmd.call === "comp" ? cmd.customerId : cmd.call === "home" || cmd.call === "callin" ? cmd.staffId : undefined;
  const offer = offers.find((o) => o.kind === cmd.call && o.ref === want);
  if (!offer) {
    if (cmd.call === "comp") return { error: "That table isn't waiting on its food." };
    if (cmd.call === "home") return { error: "They aren't on the floor right now." };
    if (cmd.call === "callin") return { error: "They're already working today." };
    return { error: "Not now." };
  }
  if (offer.why) return { error: offer.why };
  const tick = state.tick;
  switch (cmd.call) {
    case "comp": {
      const c = state.customers.find((x) => x.id === want)!;
      const pick = compPick(content, state, c)!;
      const dishId = c.order[pick.index]!;
      const customers = state.customers.map((x) => (x !== c ? x : {
        ...x, compDish: dishId, spend: Math.max(0, x.spend - pick.price),
        patience: round2(Math.min(100, x.patience + CALLS.compPatience)),
        satisfactionBonus: round2((x.satisfactionBonus ?? 0) + CALLS.compSatisfaction),
      }));
      const text = `${offer.label.replace(/^Comp/, "Comped")} (${money(pick.price)} off)`;
      return { state: withCall({ ...state, customers }, "comp", { tick, kind: "comp", ref: c.id, text, cost: pick.price }), text: `${text}. They'll hang on a bit longer.`, kind: "money" };
    }
    case "push":
    case "ease": {
      const push = cmd.call === "push";
      const until = tick + CALLS.kitchenTicks;
      const tally = tallyOf(state);
      const relief = push ? CALLS.pushFatigue : CALLS.easeFatigue;
      const staff = state.staff.map((s) => (s.role === "chef" && onFloor(s, state) ? { ...s, fatigue: round2(clamp(s.fatigue + relief, 0, 100)) } : s));
      const mods = [...(tally.mods ?? []), { kind: "kitchen" as const, value: push ? CALLS.pushMult : CALLS.easeMult, untilTick: until, source: "call" }];
      const next = withCall({ ...state, staff, service: { ...tally, mods } }, "kitchen",
        { tick, kind: cmd.call, text: push ? "Pushed the kitchen for an hour" : "Eased off the kitchen for an hour", cost: 0 },
        { kitchen: { mode: cmd.call, from: tick, until, plates0: tally.plates, quality0: tally.qualitySum } });
      return { state: next, text: push ? `Kitchen pushed until ${clockOf(until)}: faster, rougher.` : `Kitchen easing off until ${clockOf(until)}: slower, better.`, kind: "info" };
    }
    case "home": {
      const s = state.staff.find((x) => x.id === want)!;
      const pay = shiftCost(s) + offer.cost;
      const staff = state.staff.map((x) => (x === s ? { ...x, shiftCall: { day: state.day, out: tick, cost: pay } } : x));
      const next = refreshFloor(content, { ...state, staff });
      const covering = (next.ownerCovering ?? []).includes(s.role) && !(state.ownerCovering ?? []).includes(s.role);
      const rec: CallRecord = { tick, kind: "home", ref: s.id, text: `Sent ${s.name} home`, cost: offer.cost, outcome: `Saved ${money(-offer.cost)} in wages${covering ? `; you covered as ${s.role === "chef" ? "chef" : "server"} from ${clockOf(tick)}` : ""}.` };
      return { state: withCall(next, "staff", rec), text: `${s.name} has gone home early (saves ${money(-offer.cost)}).`, kind: "money" };
    }
    case "callin": {
      const s = state.staff.find((x) => x.id === want)!;
      const at = tick + CALLS.callinDelay;
      const staff = state.staff.map((x) => (x === s ? { ...x, mood: round2(clamp(x.mood + CALLS.callinMood, 0, 100)), shiftCall: { day: state.day, in: at, cost: offer.cost } } : x));
      const rec: CallRecord = { tick, kind: "callin", ref: s.id, text: `Called ${s.name} in on their day off`, cost: offer.cost };
      return { state: withCall({ ...state, staff }, "staff", rec), text: `${s.name} is on the way in (here at ${clockOf(at)}, ${money(offer.cost)}).`, kind: "money" };
    }
  }
}

// ── the service tick: arrivals and outcomes ──
function compOutcome(c: Customer | undefined, closing: boolean): string | undefined {
  if (!c) return "They left.";
  if (c.stage !== "left") return closing ? "Still waiting at closing time; they left without food." : undefined;
  if (c.walkedOut) return "They walked out anyway.";
  return `They stayed, paid ${money(c.spend)} and rated it ${c.rating ?? "?"}★.`;
}

function kitchenOutcome(state: GameState, k: NonNullable<CallsState["kitchen"]>, early: boolean): string {
  const t = tallyOf(state);
  const plates = t.plates - k.plates0;
  const q = plates > 0 ? Math.round((t.qualitySum - k.quality0) / plates) : 0;
  const what = plates ? `${plates} plate${plates === 1 ? "" : "s"} went out, average quality ${q}` : "No plates went out";
  return `${what}${early ? " (cut short at closing)" : ""}.`;
}

/** Fills in outcomes that have played out; `closing` resolves the rest. Same object back when nothing changed. */
export function resolveCalls(state: GameState, closing = false): GameState {
  const calls = state.calls;
  if (!calls || calls.day !== state.day) return state;
  let kitchen = calls.kitchen;
  let kitchenText: string | undefined;
  if (kitchen && (closing || state.tick >= kitchen.until)) {
    kitchenText = kitchenOutcome(state, kitchen, closing && state.tick < kitchen.until);
    kitchen = undefined;
  }
  const log = mapIfChanged(calls.log, (r) => {
    if (r.outcome !== undefined) return r;
    if (r.kind === "comp") {
      const o = compOutcome(state.customers.find((c) => c.id === r.ref), closing);
      return o ? { ...r, outcome: o } : r;
    }
    if ((r.kind === "push" || r.kind === "ease") && kitchenText && calls.kitchen && r.tick === calls.kitchen.from) return { ...r, outcome: kitchenText };
    return r;
  });
  if (log === calls.log && kitchen === calls.kitchen) return state;
  const { kitchen: _k, ...rest } = calls;
  return { ...state, calls: { ...rest, ...(kitchen ? { kitchen } : {}), log } };
}

/** First system of each service tick. A game that never called skips it entirely. */
export function callsSystem(content: ContentPack, state: GameState): SystemResult {
  if (!state.calls) return { state, events: [] };
  let s = state;
  const events: SimEvent[] = [];
  const due = s.staff.filter((x) => { const k = shiftCallOf(x, s.day); return !!k && k.in !== undefined && !k.here && k.in <= s.tick; });
  if (due.length) {
    const ids = new Set(due.map((x) => x.id));
    s = refreshFloor(content, { ...s, staff: s.staff.map((x) => (ids.has(x.id) ? { ...x, shiftCall: { ...x.shiftCall!, here: true } } : x)) });
    for (const x of due) events.push(logEvent(s, `${x.name} has arrived to help.`, "good"));
    const c = s.calls!;
    s = { ...s, calls: { ...c, log: c.log.map((r) => (r.kind === "callin" && r.outcome === undefined && ids.has(r.ref ?? "") ? { ...r, outcome: `Arrived at ${clockOf(s.tick)}.` } : r)) } };
  }
  return { state: resolveCalls(s), events };
}

/** The evening's lines (DayResult.calls). */
export function callLines(state: GameState): CallLine[] | undefined {
  const c = state.calls;
  if (!c || c.day !== state.day || !c.log.length) return undefined;
  return c.log.map((r) => ({ tick: r.tick, kind: r.kind, text: r.text, outcome: r.outcome ?? "", cost: r.cost }));
}

/** Pay for today's shift when a call changed it (else undefined: the normal shift cost). */
export function callShiftPay(s: Staff, day: number): number | undefined {
  return shiftCallOf(s, day)?.cost;
}
