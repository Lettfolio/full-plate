/**
 * Round 15 (A): two opt-in day rules — the day's special and the same-day emergency order.
 *
 * Neither does anything until the player uses it: every hook below returns its input unchanged (same object, no RNG
 * draw) when `GameState.special` is absent or not today's, and `GameState.emergency` only exists on a day an emergency
 * delivery was bought. So a game that never names a special or calls the van serialises byte-identically to one built
 * before these rules existed (special.test.ts pins that against hashes taken on master).
 *
 * The special (SET_SPECIAL, planning): one dish on the menu goes on the board for today.
 *  - Guests who order that course pick it SPECIAL.boost× as often (a shift inside its course: no extra guests).
 *  - The board may carry it up to SPECIAL.maxMarkup % over the menu price, and guests forgive SPECIAL.leeway of a price
 *    over its suggested price while it is the special.
 *  - Each special plate takes SPECIAL.prepMult longer to cook (a busy kitchen feels it).
 *  - The same dish day after day tires: a smaller boost on day SPECIAL.tiredFrom, none from SPECIAL.staleFrom (and the
 *    regulars sigh: a popularity nudge). A sell-out is talked about; a special nobody wanted is too.
 *
 * The emergency order (EMERGENCY_ORDER, planning): stock that arrives before the doors open, at EMERGENCY.premium over
 * the usual price and at most EMERGENCY.maxPortions portions a day.
 */
import { DIFFICULTY, EMERGENCY, SPECIAL } from "./constants";
import { formatPence } from "./money";
import { addStock, purchaseCost, stockQty } from "./stock";
import { expectedCovers, ingredientNeeds } from "./forecast";
import type { ContentPack, DayEmergency, DaySpecial, DishDef, GameState, IngredientId, MenuItem } from "./types";
import { findDish, findIngredient, logEvent, monthOf, round2, tallyOf } from "./util";
import type { SystemResult } from "./systems/system";
import type { Rng } from "./rng";

// ── the special ──

/** Today's special when one is named for today and the dish is on the (active) menu; otherwise undefined. */
export function activeSpecial(state: GameState): GameState["special"] {
  const sp = state.special;
  if (!sp || sp.day !== state.day) return undefined;
  return state.menu.some((m) => m.dishId === sp.dishId && m.active) ? sp : undefined;
}

export type Board = DaySpecial["board"];

export function boardOf(streak: number): Board {
  return streak >= SPECIAL.staleFrom ? "stale" : streak >= SPECIAL.tiredFrom ? "tired" : "fresh";
}

/** The order-weight multiplier for a special on its `streak`-th day running. */
export function specialBoost(streak: number): number {
  const b = boardOf(streak);
  return b === "fresh" ? SPECIAL.boost : b === "tired" ? SPECIAL.tiredBoost : 1;
}

/** The board's price: the menu price plus `markup` per cent, to the nearest 10p (never below the menu price). */
export function specialPrice(menuPrice: number, markup: number): number {
  if (!markup) return menuPrice;
  return Math.max(menuPrice, Math.round((menuPrice * (100 + markup)) / 1000) * 10);
}

/** Menu price of a dish as guests pay it today (the special's board price when it is today's special). */
export function priceToday(state: GameState, dishId: string): number {
  const price = state.menu.find((m) => m.dishId === dishId)?.price ?? 0;
  const sp = state.special;
  if (!sp || sp.day !== state.day || sp.dishId !== dishId || !sp.markup) return price;
  return activeSpecial(state) ? specialPrice(price, sp.markup) : price;
}

/** The menu item as guests see it today (board price for the special); the same object otherwise. */
export function specialItem(state: GameState, item: MenuItem): MenuItem {
  const sp = state.special;
  if (!sp || sp.day !== state.day || sp.dishId !== item.dishId || !sp.markup) return item;
  return { ...item, price: specialPrice(item.price, sp.markup) };
}

/**
 * Days in a row `dishId` has been the special before `day` (the open days just before it whose DayResult.special was
 * this dish; a closed day or a day without it breaks the run).
 */
export function runBefore(state: GameState, dishId: string, day = state.day): number {
  let n = 0;
  let d = day - 1;
  for (let i = state.history.length - 1; i >= 0; i--) {
    const h = state.history[i]!;
    if (h.day > d) continue;
    if (h.day !== d || h.special?.dishId !== dishId || h.special.off) break;
    n++;
    d--;
  }
  return n;
}

/**
 * Mean plates sold of `dishId` on recent ordinary open days (it was on the menu and wasn't the special): the menu item's
 * rolling window (`recent`, one entry per open day) lined up with the last open days of history. Undefined with none.
 */
export function usualSales(state: GameState, dishId: string): number | undefined {
  return usualOf(state, dishId)?.sold;
}

/** Its mean plates sold on recent ordinary open days, and its mean share of those nights' guests. */
export function usualOf(state: GameState, dishId: string): { sold: number; perCover: number } | undefined {
  const item = state.menu.find((m) => m.dishId === dishId);
  const recent = item?.recent ?? [];
  if (!recent.length) return undefined;
  const open = state.history.filter((h) => !h.closed).slice(-recent.length);
  const offset = recent.length - open.length;
  let sum = 0;
  let covers = 0;
  let n = 0;
  for (let i = recent.length - 1; i >= 0 && n < SPECIAL.usualDays; i--) {
    const h = open[i - offset];
    if (!h || h.special?.dishId === dishId) continue;
    sum += recent[i]!.sold;
    covers += h.covers;
    n++;
  }
  return n ? { sold: round2(sum / n), perCover: covers ? sum / covers : 0 } : undefined;
}

/**
 * Evening (before ReputationSystem): what the special did tonight, and its popularity nudge (folded in through the
 * tally's popularityBonus). Returns the input unchanged without a special today or on a closed day.
 */
export function specialSystem(content: ContentPack, state: GameState, _rng?: Rng): SystemResult {
  const sp = activeSpecial(state);
  if (!sp || state.todays.closed) return { state, events: [] };
  const tally = tallyOf(state);
  const line = tally.dishes[sp.dishId];
  const sold = line?.sold ?? 0;
  const plated = line?.plated ?? 0;
  const pulled = (state.eightySixed ?? []).includes(sp.dishId);
  const off = pulled && plated === 0;
  const soldOut = pulled && plated > 0;
  const u = usualOf(state, sp.dishId);
  const usual = u?.sold;
  // "Slow" is judged against tonight's guests (a quiet night isn't the special's fault).
  const expected = u ? u.perCover * (state.todays.covers ?? 0) : undefined;
  const board = boardOf(sp.streak);
  let nudge = 0;
  if (!off) {
    if (board === "stale") nudge = SPECIAL.staleNudge;
    else if (soldOut && sold >= SPECIAL.sellOutMin) nudge = SPECIAL.sellOutNudge;
    else if (expected !== undefined && expected >= 3 && sold < expected * SPECIAL.slowShare) nudge = SPECIAL.slowNudge;
  }
  const special: DaySpecial = {
    dishId: sp.dishId, streak: sp.streak, markup: sp.markup, sold,
    // Round 15 review (A × B): comped plates are in `sold` (they were eaten) but paid nothing; say how many.
    ...(line?.comped ? { comped: line.comped } : {}),
    revenue: Math.round(line?.revenue ?? 0), margin: Math.round(line?.margin ?? 0),
    ...(usual !== undefined ? { usual } : {}),
    soldOut, nudge, board, ...(off ? { off: true } : {}),
  };
  const name = findDish(content, sp.dishId)?.name ?? sp.dishId;
  const events = nudge > 0 ? [logEvent(state, `The ${name} sold out — people noticed.`, "good")]
    : nudge < 0 ? [logEvent(state, board === "stale" ? `The ${name} again? The regulars have noticed.` : `Not many takers for the ${name} tonight.`, "bad")]
    : [];
  const service = nudge ? { ...tally, popularityBonus: (tally.popularityBonus ?? 0) + nudge } : tally;
  return { state: { ...state, service, todays: { ...state.todays, special } }, events };
}

const PLANNING_ONLY = (state: GameState, what: string): string | undefined => (state.phase === "planning" ? undefined : `Can't ${what} during ${state.phase}.`);

/** SET_SPECIAL handler body: returns the new state and log line, or a refusal reason. */
export function setSpecial(content: ContentPack, state: GameState, dishId: unknown, markup: unknown): { state: GameState; text: string } | string {
  const bad = PLANNING_ONLY(state, "change the special");
  if (bad) return bad;
  if (dishId === null) {
    if (state.special?.day !== state.day) return "There's no special today.";
    const { special: _s, ...rest } = state;
    return { state: rest as GameState, text: "No special today." };
  }
  if (typeof dishId !== "string") return "Pick a dish for the special.";
  const item = state.menu.find((m) => m.dishId === dishId);
  const dish = findDish(content, dishId);
  if (!item || !dish) return "The special has to be on the menu.";
  if (!item.active) return `${dish.name} is switched off on the menu.`;
  const m = markup === undefined ? 0 : markup;
  if (typeof m !== "number" || !Number.isInteger(m) || m < 0 || m > SPECIAL.maxMarkup) return `The board can add 0 to ${SPECIAL.maxMarkup}% to the price.`;
  const streak = runBefore(state, dishId) + 1;
  const special = { day: state.day, dishId, markup: m, streak };
  const price = specialPrice(item.price, m);
  return { state: { ...state, special }, text: `Today's special: ${dish.name} at ${formatPence(price)}.` };
}

// ── the emergency order ──

/** Portions the van can still bring today. */
export function emergencyLeft(state: GameState): number {
  const used = state.emergency?.day === state.day ? state.emergency.qty : 0;
  return Math.max(0, EMERGENCY.maxPortions - used);
}

/** Price of `qty` portions delivered today (the premium included), and the premium alone. */
export function emergencyCost(content: ContentPack, state: GameState, ingredientId: IngredientId, qty: number): { cost: number; premium: number } {
  const ing = findIngredient(content, ingredientId);
  if (!ing || qty <= 0) return { cost: 0, premium: 0 };
  const base = purchaseCost(ing, qty, monthOf(state.day), DIFFICULTY[state.difficulty].costMult);
  const cost = Math.round(base * (1 + EMERGENCY.premium));
  return { cost, premium: cost - base };
}

/** The opening day's stock comes with the first service, so there's nothing to rush in yet. */
const firstServiceAhead = (state: GameState) => state.stats.daysOpen === 0 && state.history.every((h) => h.closed === true);

export function emergencyOrder(content: ContentPack, state: GameState, ingredientId: unknown, qty: unknown, overdraft: number): { state: GameState; text: string } | string {
  const bad = PLANNING_ONLY(state, "call the van");
  if (bad) return bad;
  const ing = typeof ingredientId === "string" ? findIngredient(content, ingredientId) : undefined;
  if (!ing) return "Unknown ingredient.";
  if (firstServiceAhead(state)) return "Your opening stock arrives when you open.";
  const left = emergencyLeft(state);
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty <= 0) return "Order at least 1 portion.";
  if (!left) return "The van is full for today.";
  if (qty > left) return `The van only has room for ${left} more portion${left === 1 ? "" : "s"} today.`;
  const { cost, premium } = emergencyCost(content, state, ing.id, qty);
  if (state.cash - cost < -overdraft) return `The supplier won't extend more credit for ${ing.name}.`;
  const prev = state.emergency?.day === state.day ? state.emergency : { day: state.day, qty: 0, cost: 0, premium: 0 };
  const next: GameState = {
    ...state,
    cash: state.cash - cost,
    stock: addStock(state.stock, ing.id, qty, state.day, cost / qty),
    emergency: { day: state.day, qty: prev.qty + qty, cost: prev.cost + cost, premium: prev.premium + premium },
  };
  return { state: next, text: `Rushed in ${qty} × ${ing.name} for ${formatPence(cost)} (here before opening).` };
}

/** DayResult.emergency for today, or undefined. */
export function dayEmergency(state: GameState): DayEmergency | undefined {
  const e = state.emergency;
  return e && e.day === state.day ? { qty: e.qty, cost: e.cost, premium: e.premium } : undefined;
}

/**
 * The emergency order the UI suggests (and the headless owners use): what tonight's forecast needs that isn't on the
 * shelf, scaled down to the van's room. With `dishIds`, only those dishes' ingredients (e.g. the dishes the larder
 * can't make at all). Lines are whole portions, in content order; `plates` is how many more plates of the dishes it
 * was built for the shelf can make afterwards (at least, counting each dish alone).
 */
export function emergencyPlan(content: ContentPack, state: GameState, dishIds?: readonly string[]): { lines: [IngredientId, number][]; cost: number; premium: number; qty: number } {
  const room = emergencyLeft(state);
  const empty = { lines: [] as [IngredientId, number][], cost: 0, premium: 0, qty: 0 };
  if (!room || state.phase !== "planning" || firstServiceAhead(state)) return empty;
  const covers = expectedCovers(content, state);
  let needs = ingredientNeeds(content, state, covers);
  if (dishIds) {
    const want = new Set(dishIds.flatMap((id) => findDish(content, id)?.ingredients.map((i) => i.id) ?? []));
    needs = new Map([...needs].filter(([id]) => want.has(id)));
  }
  const gaps: [IngredientId, number][] = [];
  for (const [id, need] of needs) {
    const gap = Math.ceil(need - stockQty(state.stock, id) - 1e-9);
    if (gap > 0) gaps.push([id, gap]);
  }
  const total = gaps.reduce((a, [, g]) => a + g, 0);
  if (!total) return empty;
  const scale = Math.min(1, room / total);
  const lines: [IngredientId, number][] = [];
  let qty = 0;
  for (const [id, gap] of gaps) {
    const q = Math.min(room - qty, Math.max(1, Math.floor(gap * scale)));
    if (q <= 0) break;
    lines.push([id, q]);
    qty += q;
  }
  let cost = 0;
  let premium = 0;
  for (const [id, q] of lines) {
    const c = emergencyCost(content, state, id, q);
    cost += c.cost;
    premium += c.premium;
  }
  return { lines, cost, premium, qty };
}

/** Plates of `dish` the shelf could make with `extra` portions added (the UI's "enough for about N plates"). */
export function platesWith(state: GameState, dish: DishDef, extra: readonly [IngredientId, number][] = []): number {
  const add = new Map(extra);
  let n = Infinity;
  for (const ing of dish.ingredients) n = Math.min(n, Math.floor((stockQty(state.stock, ing.id) + (add.get(ing.id) ?? 0) + 1e-9) / ing.qty));
  return Number.isFinite(n) ? n : 0;
}
