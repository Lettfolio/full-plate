/**
 * Round 15 (A): the day's special, game side. `specialPicks` ranks the dishes worth putting on the board this morning,
 * each with one honest "why today" line worked out from the larder, the margins, the calendar (weekend, season, an event
 * bringing people in), yesterday's sales, a regular's VIP order and how long it has been on already. The sim rules are
 * sim-core `special.ts`; this only reads them. Lives in the Today card's lazy chunk; never import it from main-chunk code.
 */
import type { ContentPack, DaySpecial, GameState } from "@full-plate/sim-core";
import { boardOf, expectedCovers, isWeekend, monthOf, platesWith, runBefore, SPECIAL, specialBoost, specialPrice, usualSales } from "../sim";
import { formatPence } from "./format";
import { WEEKDAY_NAMES, weekdayIndex } from "./calendar";

export interface SpecialPick {
  dishId: string;
  name: string;
  /** The one "why today" line. */
  why: string;
  /** "good" reasons first; "warn" = it would be tired, stale or sell out early. */
  tone: "good" | "warn";
  score: number;
  streak: number;
  board: DaySpecial["board"];
  /** Plates the larder can make now. */
  plates: number;
  /** Menu price and the board's +10% price (equal when the markup would cost orders). */
  price: number;
  boardPrice: number;
  /** +10% sits inside the guests' leeway (no orders lost for it). */
  markupFree: boolean;
}

const cost = (content: ContentPack, id: string) => {
  const d = content.dishes.find((x) => x.id === id);
  if (!d) return 0;
  return Math.round(d.ingredients.reduce((a, i) => a + (content.ingredients.find((g) => g.id === i.id)?.unitCost ?? 0) * i.qty, 0));
};

const ordinal = (n: number) => (n === 2 ? "second" : n === 3 ? "third" : n === 4 ? "fourth" : n === 5 ? "fifth" : `${n}th`);

/**
 * The dishes worth the board today, best first (only active dishes the larder can make at least once). `vip` maps a dish
 * to the first name of a regular whose VIP order is today.
 */
export function specialPicks(content: ContentPack, game: GameState, vip: ReadonlyMap<string, string> = new Map()): SpecialPick[] {
  const active = game.menu.filter((m) => m.active && !(game.eightySixed ?? []).includes(m.dishId));
  const dishes = active.map((m) => ({ m, d: content.dishes.find((x) => x.id === m.dishId)! })).filter((x) => x.d);
  const covers = Math.max(1, expectedCovers(content, game));
  const yesterday = game.history.find((h) => h.day === game.day - 1 && !h.closed);
  const month = monthOf(game.day);
  const busy = isWeekend(game.day) || game.footfallMods.some((f) => f.mult > 1);
  const marginOf = (id: string, price: number) => price - cost(content, id);
  const courseMean = new Map<string, number>();
  for (const { m, d } of dishes) courseMean.set(d.course, (courseMean.get(d.course) ?? 0) + marginOf(m.dishId, m.price));
  const courseCount = new Map<string, number>();
  for (const { d } of dishes) courseCount.set(d.course, (courseCount.get(d.course) ?? 0) + 1);
  const bestMargin = Math.max(...dishes.filter(({ d }) => d.course === "main").map(({ m }) => marginOf(m.dishId, m.price)), -Infinity);
  const out: SpecialPick[] = [];
  for (const { m, d } of dishes) {
    const plates = platesWith(game, d);
    if (plates < 1) continue;
    const streak = runBefore(game, d.id) + 1;
    const board = boardOf(streak);
    const markupFree = m.price <= d.suggestedPrice * (1 + SPECIAL.leeway) - 1;
    const boardPrice = markupFree ? specialPrice(m.price, 10) : m.price;
    const n = courseCount.get(d.course) ?? 1;
    const others = n > 1 ? (courseMean.get(d.course)! - marginOf(d.id, m.price)) / (n - 1) : marginOf(d.id, m.price);
    const usual = usualSales(game, d.id) ?? covers * (d.course === "main" ? 1 : 0.3) / n;
    const want = usual * specialBoost(streak);
    const can = Math.min(want, plates);
    const margin = marginOf(d.id, boardPrice);
    // Shelf life: an ingredient of this dish on its last day or so, with a few plates' worth on the shelf.
    const ageing = d.ingredients
      .map((i) => ({ i, def: content.ingredients.find((g) => g.id === i.id), row: game.stock.find((s) => s.ingredientId === i.id) }))
      .find((x) => x.def && x.row && x.row.qty >= i3(x.i.qty) && game.day - x.row.oldestDay >= x.def.shelfLifeDays - 1);
    const seasonal = d.ingredients.map((i) => content.ingredients.find((g) => g.id === i.id)).find((g) => g?.seasonality?.includes(month));
    let score = (can - usual) * (margin - others) + Math.min(can, usual) * (boardPrice - m.price) + (ageing ? 400 * Math.min(plates, 10) : 0) + (vip.has(d.id) ? 1500 : 0);
    if (n < 2) score -= 2000; // nothing to shift orders away from
    if (board === "tired") score -= 1500;
    if (board === "stale") score -= 6000;
    let why: string;
    let tone: SpecialPick["tone"] = "good";
    if (board === "stale") { why = `Its ${ordinal(streak)} day running: the regulars are bored of it.`; tone = "warn"; }
    else if (board === "tired") { why = `Its third day running: it's getting tired.`; tone = "warn"; }
    else if (plates < want * 0.8) { why = `Only ${plates} plate${plates === 1 ? "" : "s"}' worth in the larder: it would sell out early.`; tone = "warn"; }
    else if (vip.has(d.id)) why = `${vip.get(d.id)}'s VIP order is the ${d.name} today.`;
    else if (ageing) why = `The ${ageing.def!.name.toLowerCase()} needs using today, and there's enough for ${plates} plates.`;
    else if (yesterday && usual >= 3 && (yesterday.perDish?.[d.id]?.sold ?? 0) < usual * 0.6) why = `Only ${yesterday.perDish?.[d.id]?.sold ?? 0} sold yesterday: the board would give it a push.`;
    else if (d.course === "main" && marginOf(d.id, m.price) >= bestMargin && n > 1) why = `Your best margin on the mains: ${formatPence(marginOf(d.id, m.price))} a plate.`;
    else if (seasonal) why = `${seasonal.name} is in season: cheaper, and better.`;
    else if (n < 2) why = `The only ${d.course} on the menu, so there's nothing for it to win orders from.`;
    else why = `${formatPence(margin)} a plate, with ${plates} plates' worth on the shelf.`;
    if (tone === "good" && busy) why += isWeekend(game.day) ? ` And it's ${WEEKDAY_NAMES[weekdayIndex(game.day)]}: a busy night to push it.` : " And there are extra people about today.";
    out.push({ dishId: d.id, name: d.name, why, tone, score, streak, board, plates, price: m.price, boardPrice, markupFree });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

const i3 = (q: number) => Math.max(3, q * 3);
