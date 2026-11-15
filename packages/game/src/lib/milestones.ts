/**
 * Round 15 (D): the book of firsts and records. Everything here is worked out from what the game already keeps — the
 * sim's history (400 days), its state, PathMeta (the regulars' memo, the fork, the paths, the brand, the cookbook, the
 * last hands-on score) — and the sim never sees any of it. The only thing stored is `meta.milestones` (MilestonesMemo,
 * paths.ts), the fold so far: when each milestone was earned (and one line about that day), the totals and streaks the
 * book counts itself, the records and each finished year's numbers. App's `useMilestonesMemo` (lib/milestonesHook.ts,
 * main chunk) imports this lazily after each day ends and hands `milestonesFrom`'s memo to the reducer.
 *
 * Rules that keep it honest:
 * - Nothing rewards bad play: no milestone for going bust, closing, losing money or walking guests out.
 * - Not farmable: the memo only moves forward (the reducer refuses an older one); a reload replays the same days to
 *   the same results (the sim is deterministic); a daily challenge never folds (its game is a scenario, not hers).
 * - An old save is back-filled from the history it still has; what happened before that is "before the book began"
 *   (day −1), never a made-up day.
 *
 * A lazy chunk (it uses the voices data for the regulars' names): never import it from main-chunk code.
 */
import { DECOR_SLOTS, type DayResult, type GameState } from "@full-plate/sim-core";
import { isCustomDishId } from "@full-plate/content";
import { REGULAR_BEATS } from "@full-plate/content/voices";
import type { MilestonesMemo, MsRec, MsRecordId, MsYear, PathMeta } from "../state/paths";
import { content } from "../sim";
import { dishName } from "./content";
import { formatPounds } from "./format";
import { regularsOf, type RegularState } from "./regulars";
import { rewardOf, type Reward } from "./milestoneRewards";

export type MsGroup = "kitchen" | "money" | "people" | "rep" | "style" | "paths" | "hands" | "friends";
export const GROUPS: readonly { id: MsGroup; title: string }[] = [
  { id: "kitchen", title: "In the kitchen" },
  { id: "money", title: "Money" },
  { id: "people", title: "People" },
  { id: "rep", title: "Reputation" },
  { id: "style", title: "Style" },
  { id: "paths", title: "The long game" },
  { id: "hands", title: "Hands-on" },
  { id: "friends", title: "Friends" },
];

/** What the book needs to look at. `meta` is the PathMeta (only the parts named are read). */
export interface MsCtx {
  game: GameState;
  meta: Pick<PathMeta, "voices" | "fork" | "empire" | "stars" | "brand" | "customDishes" | "win" | "shiftSummary" | "milestones" | "mode" | "challenge">;
}

export interface MilestoneDef {
  id: string;
  group: MsGroup;
  title: string;
  /** What earns it, said plainly. A hidden one shows `hint` instead until it's earned. */
  text: string;
  hidden?: true;
  hint?: string;
  /** Honest progress toward it, when there is a number to count: [have, need, what is counted]. */
  progress?: (c: MsCtx, m: MilestonesMemo | undefined) => [number, number, string] | undefined;
  /** Only shown on this path (or once it is earned). */
  path?: "empire" | "stars";
}

// ── thresholds (pence for money) ──
export const BIG_NIGHT = 50_000;
export const HUGE_NIGHT = 200_000;
export const RAINY_DAY = 1_000_000;
export const SIX_FIGURES = 10_000_000;
export const RAVE_RATING = 4.5;
export const RAVE_GUESTS = 15;
export const PLATE_PERFECT = 90;
export const MENU_SPREAD = 8;
export const WEEK = 7;
export const YEAR_DAYS = 365;
const ROLES_ALL = ["chef", "server", "bar", "manager"] as const;

const plain = (n: number) => Math.round(n).toLocaleString("en-GB");
const money = (p: number) => formatPounds(p);
const maxOf = (xs: Iterable<number>) => { let m = 0; for (const x of xs) if (x > m) m = x; return m; };
const topDish = (m: MilestonesMemo | undefined): [string, number] | undefined => {
  let best: [string, number] | undefined;
  for (const [id, n] of Object.entries(m?.c.dish ?? {})) if (!best || n > best[1] || (n === best[1] && id < best[0])) best = [id, n];
  return best;
};

export const MILESTONES: readonly MilestoneDef[] = [
  // in the kitchen
  { id: "first_night", group: "kitchen", title: "Doors open", text: "Serve your first guest." },
  { id: "full_menu", group: "kitchen", title: "Something for everyone", text: `Sell ${MENU_SPREAD} different dishes in one night.`,
    progress: (c) => [maxOf(c.game.history.map(soldDishes)), MENU_SPREAD, "dishes in one night (your best)"] },
  { id: "plate_90", group: "kitchen", title: "Plate perfect", text: `Plate a dish five or more times in a night at an average quality of ${PLATE_PERFECT} or better.` },
  { id: "invented_sold", group: "kitchen", title: "Your own recipe", text: "Sell a plate of a dish you invented." },
  { id: "dish_100", group: "kitchen", title: "The usual, please", text: "Sell 100 plates of one dish.",
    progress: (_c, m) => [topDish(m)?.[1] ?? 0, 100, "plates of your best seller"] },
  { id: "dish_500", group: "kitchen", title: "Known for it", text: "Sell 500 plates of one dish.", hidden: true, hint: "Keep one dish on long enough and people stop reading the menu." },
  // money
  { id: "first_profit", group: "money", title: "In the black", text: "Make a profit on a night." },
  { id: "profit_week", group: "money", title: "A good week", text: `${WEEK} profitable open nights in a row (a day off doesn't count against it).`,
    progress: (_c, m) => [m?.run.prof ?? 0, WEEK, "in a row now"] },
  { id: "night_500", group: "money", title: "Big night", text: `Make ${money(BIG_NIGHT)} profit in one night.`,
    progress: (_c, m) => [Math.max(0, m?.rec.best?.[1] ?? 0), BIG_NIGHT, "pence"] },
  { id: "night_2000", group: "money", title: "Champagne problems", text: `Make ${money(HUGE_NIGHT)} profit in one night.`, hidden: true, hint: "A night so good the till needs a lie down." },
  { id: "cash_10k", group: "money", title: "Rainy-day fund", text: `End a day with ${money(RAINY_DAY)} in the bank.`,
    progress: (c) => [Math.max(0, c.game.cash), RAINY_DAY, "pence"] },
  { id: "loan_paid", group: "money", title: "Owe nobody", text: "Pay off the bank loan.",
    progress: (c) => (c.game.loan.principal > 0 ? [c.game.loan.principal - Math.max(0, c.game.loan.remaining), c.game.loan.principal, "pence"] : undefined) },
  { id: "takings_100k", group: "money", title: "Six figures", text: `Take ${money(SIX_FIGURES)} over the counter in all.`,
    progress: (_c, m) => [m?.c.revenue ?? 0, SIX_FIGURES, "pence"] },
  // people
  { id: "first_hire", group: "people", title: "Not alone any more", text: "Hire someone." },
  { id: "full_team", group: "people", title: "The whole crew", text: "Have a chef, a server, a bar person and a manager on the team at the same time.",
    progress: (c) => [ROLES_ALL.filter((r) => c.game.staff.some((s) => s.role === r)).length, ROLES_ALL.length, "of the four jobs filled"] },
  { id: "trained", group: "people", title: "Back to school", text: "Train someone to level 1 on a training track." },
  { id: "master", group: "people", title: "Top of the class", text: "Train someone to level 3 on a track.", hidden: true, hint: "Someone on your team could go all the way." },
  { id: "lifer", group: "people", title: "In it for the long haul", text: "Keep someone on the team for a whole year.",
    progress: (c) => [maxOf(c.game.staff.map((s) => c.game.day - s.hiredDay)), YEAR_DAYS, "days (your longest-serving)"] },
  { id: "regular_first", group: "people", title: "A familiar face", text: "Someone becomes a regular." },
  { id: "vip_good", group: "people", title: "Their usual", text: "Meet a regular's VIP order on a good night." },
  { id: "regular_story", group: "people", title: "The whole story", text: "See one regular's story through to the end.",
    progress: (c) => [maxOf(regs(c).map((s) => s.done.filter((b) => b.beat > 0).length)), REGULAR_BEATS, "chapters of your furthest regular"] },
  { id: "regulars_all", group: "people", title: "Everybody knows your name", text: "Every regular in town has joined.", hidden: true, hint: "There are more faces to come. Quite a few more." },
  // reputation
  { id: "covers_100", group: "rep", title: "A hundred mouths", text: "Serve 100 guests in all.", progress: (_c, m) => [m?.c.covers ?? 0, 100, "guests"] },
  { id: "covers_1000", group: "rep", title: "Four figures", text: "Serve 1,000 guests in all.", progress: (_c, m) => [m?.c.covers ?? 0, 1000, "guests"] },
  { id: "covers_10000", group: "rep", title: "Small town, fed", text: "Serve 10,000 guests in all.", hidden: true, hint: "Keep going. No, further." },
  { id: "rave_night", group: "rep", title: "Rave night", text: `Average ${RAVE_RATING}★ or better on a night with ${RAVE_GUESTS} or more guests.` },
  { id: "critic", group: "rep", title: "The critic liked it", text: "Get a 4★ or better review from a critic." },
  { id: "popular_80", group: "rep", title: "Talk of the town", text: "Reach 80 popularity.", progress: (c) => [Math.floor(c.game.reputation.popularity), 80, "popularity"] },
  { id: "prestige_60", group: "rep", title: "Serious about food", text: "Reach 60 prestige.", progress: (c) => [Math.floor(c.game.reputation.prestige), 60, "prestige"] },
  { id: "clipping", group: "rep", title: "In the paper", text: "Win the framed clipping from the chef across the road." },
  // style
  { id: "brand_set", group: "style", title: "Making it yours", text: "Design your own brand in the brand kit." },
  { id: "decor_first", group: "style", title: "A bit of colour", text: "Fit your first piece of decor." },
  { id: "decor_all", group: "style", title: "Every corner done", text: "Fit something you chose in every part of the room.",
    progress: (c) => [Object.keys(c.game.decor?.slots ?? {}).length, DECOR_SLOTS.length, "parts of the room"] },
  { id: "tables_max", group: "style", title: "Not one more chair", text: "Fill the room with tables.",
    progress: (c) => [c.game.tables.length, content.balance.maxTables, "tables"] },
  { id: "full_house", group: "style", title: "Full house", text: "Serve twice as many guests as you have seats in one night." },
  // the long game
  { id: "year_one", group: "paths", title: "One year in", text: "Trade for a whole year.", progress: (c) => [Math.min(YEAR_DAYS, c.game.day), YEAR_DAYS, "days"] },
  { id: "fork", group: "paths", title: "A fork in the road", text: "Choose your path: the Empire or the Stars." },
  { id: "empire_two", group: "paths", title: "Two of us", text: "Open a second restaurant on the Empire path.", path: "empire" },
  { id: "empire_million", group: "paths", title: "A million served", text: "Serve a million meals across the Empire.", path: "empire", hidden: true, hint: "The counter on the Empire keeps turning." },
  { id: "stars_one", group: "paths", title: "A star is born", text: "Win a star from the guide on the Stars path.", path: "stars" },
  { id: "stars_three", group: "paths", title: "Three stars", text: "Hold three stars from the guide.", path: "stars", hidden: true, hint: "One star is nice. People talk about the other two." },
  { id: "ending", group: "paths", title: "Happily ever after", text: "Win the game.", hidden: true, hint: "There's an ending out there with your name on it." },
  // hands-on
  { id: "hands_first", group: "hands", title: "Hands dirty", text: "Cook a plate yourself on a hands-on shift." },
  { id: "hands_100", group: "hands", title: "Line cook", text: "Cook 100 plates yourself.", progress: (_c, m) => [m?.c.mine ?? 0, 100, "plates"] },
  { id: "hands_3star", group: "hands", title: "Three-star shift", text: "Score three stars on a hands-on shift." },
  // friends (noted by noteFriendMoment, lib/milestonesHook.ts: nothing about them is in the save otherwise)
  { id: "friends_share", group: "friends", title: "Open house", text: "Share your restaurant with a friend." },
  { id: "friends_coop", group: "friends", title: "Two in the kitchen", text: "Run a day with a friend in co-op." },
];
export const MILESTONE_IDS: readonly string[] = MILESTONES.map((m) => m.id);
const BY_ID = new Map(MILESTONES.map((m) => [m.id, m]));
export const milestoneDef = (id: string): MilestoneDef | undefined => BY_ID.get(id);

/** The records the book keeps, in the order it shows them. */
export const RECORDS: readonly { id: MsRecordId; title: string }[] = [
  { id: "best", title: "Best night" },
  { id: "busy", title: "Busiest night" },
  { id: "rated", title: `Best-rated night (${RAVE_GUESTS}+ guests)` },
  { id: "clean", title: "Most guests with nobody walking out" },
  { id: "full", title: "Longest full-house run" },
  { id: "prof", title: "Longest profitable run" },
  { id: "shift", title: "Best hands-on shift" },
  { id: "quick", title: "Quickest hands-on service" },
];

// ── per-night facts ──
const soldDishes = (d: DayResult): number => Object.values(d.perDish ?? {}).filter((x) => x.sold > 0).length;
const open = (d: DayResult): boolean => !d.closed && d.covers > 0;
const seatsOf = (game: GameState) => game.tables.reduce((a, t) => a + t.seats, 0);
const regs = (c: MsCtx): RegularState[] => regularsOf(c.game, c.meta.voices);
const nightLine = (d: DayResult) => `${plain(d.covers)} guest${d.covers === 1 ? "" : "s"}, ${money(d.revenue)} taken, ${d.profit >= 0 ? `${money(d.profit)} profit` : `${money(-d.profit)} down`}`;

/** A memo the fold can resume from (the same game's, not ahead of the history it is given). */
export const usableBook = (game: Pick<GameState, "history">, memo: MilestonesMemo | undefined): MilestonesMemo | undefined =>
  memo && memo.v === 1 && memo.day <= (game.history.at(-1)?.day ?? -1) ? memo : undefined;

const better = (r: MsRec | undefined, v: number) => r === undefined || v > r[1];

/** Every year that ends on or before `upto` and isn't in the memo yet, from the history the game still holds. */
function addYears(m: MilestonesMemo, history: readonly DayResult[], upto: number): void {
  const have = new Set((m.years ?? []).map((y) => y.y));
  for (let y = 1; y * YEAR_DAYS - 1 <= upto; y++) {
    if (have.has(y)) continue;
    const lo = (y - 1) * YEAR_DAYS, hi = y * YEAR_DAYS - 1;
    const days = history.filter((d) => d.day >= lo && d.day <= hi);
    if (!days.length) continue;
    const nights = days.filter(open);
    const dish: Record<string, number> = {};
    for (const d of nights) for (const [id, x] of Object.entries(d.perDish ?? {})) dish[id] = (dish[id] ?? 0) + x.sold;
    const top = Object.entries(dish).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    const best = nights.reduce<DayResult | undefined>((a, d) => (!a || d.profit > a.profit ? d : a), undefined);
    const busy = nights.reduce<DayResult | undefined>((a, d) => (!a || d.covers > a.covers ? d : a), undefined);
    const year: MsYear = {
      y, from: days[0]!.day,
      open: nights.length,
      covers: nights.reduce((a, d) => a + d.covers, 0),
      revenue: days.reduce((a, d) => a + d.revenue, 0),
      profit: days.reduce((a, d) => a + d.profit, 0),
      rating: nights.length ? Math.round((nights.reduce((a, d) => a + d.averageRating, 0) / nights.length) * 100) : 0,
      ...(best ? { best: [best.day, best.profit, best.covers] as MsRec } : {}),
      ...(busy ? { busy: [busy.day, busy.covers] as MsRec } : {}),
      ...(top && top[1] > 0 ? { dish: [top[0], top[1]] as [string, number] } : {}),
    };
    m.years = [...(m.years ?? []), year].sort((a, b) => a.y - b.y);
  }
}

/**
 * The book as of the last day in the history, resumed from `prev` when it can be. `fresh` lists the milestones earned
 * on the last day folded — only when the book was already open (a back-fill earns quietly), so the evening's one
 * toast is about tonight.
 */
export function milestonesFrom(c: MsCtx, prev?: MilestonesMemo): { memo: MilestonesMemo; fresh: string[] } {
  const { game, meta } = c;
  const history = game.history;
  const last = history.at(-1)?.day ?? -1;
  const base = usableBook(game, prev);
  const backfill = !base;
  const first = history[0]?.day ?? 0;
  // A new book starts its totals from the sim's lifetime stats minus what the history it reads will add.
  const m: MilestonesMemo = base
    ? { ...base, got: { ...base.got }, c: { ...base.c, dish: { ...base.c.dish } }, run: { ...base.run }, rec: { ...base.rec }, ...(base.years ? { years: [...base.years] } : {}) }
    : {
      v: 1, seed: game.seed, day: -1, from: first, got: {},
      c: {
        covers: Math.max(0, game.stats.totalCovers - history.reduce((a, d) => a + d.covers, 0)),
        revenue: Math.max(0, game.stats.totalRevenue - history.reduce((a, d) => a + d.revenue, 0)),
        open: Math.max(0, game.stats.daysOpen - history.filter(open).length),
        mine: 0, dish: {},
      },
      run: { prof: 0, full: 0 }, rec: {},
    };
  const fresh: string[] = [];
  const earn = (id: string, day: number, detail: string) => {
    if (m.got[id] !== undefined || !BY_ID.has(id)) return;
    m.got[id] = [day, detail.slice(0, 120)];
    if (!backfill && day === last && day >= 0) fresh.push(id);
  };
  // Earned before the history the book can read: no made-up day.
  const before = first > 0 && backfill;
  if (before) {
    if (m.c.covers >= 1) earn("first_night", -1, "");
    if (m.c.covers >= 100) earn("covers_100", -1, "");
    if (m.c.covers >= 1000) earn("covers_1000", -1, "");
    if (m.c.covers >= 10000) earn("covers_10000", -1, "");
    if (m.c.revenue >= SIX_FIGURES) earn("takings_100k", -1, "");
    if (first >= YEAR_DAYS) earn("year_one", -1, "");
  }
  const seats = seatsOf(game);
  for (const d of history) {
    if (d.day <= m.day) continue;
    m.day = d.day;
    const isOpen = open(d);
    const beforeCovers = m.c.covers;
    m.c.covers += d.covers;
    m.c.revenue += d.revenue;
    if (isOpen) m.c.open += 1;
    for (const [id, x] of Object.entries(d.perDish ?? {})) if (x.sold > 0) m.c.dish[id] = (m.c.dish[id] ?? 0) + x.sold;
    const mine = d.perChef?.player?.plates ?? 0;
    m.c.mine += mine;
    if (d.day === YEAR_DAYS - 1) earn("year_one", d.day, `Day ${YEAR_DAYS}: ${nightLine(d)}.`);
    if (!isOpen) continue; // a closed day neither earns nor breaks a run
    const line = nightLine(d);
    if (beforeCovers < 1) earn("first_night", d.day, `${line}.`);
    for (const [n, id] of [[100, "covers_100"], [1000, "covers_1000"], [10000, "covers_10000"]] as const)
      if (beforeCovers < n && m.c.covers >= n) earn(id, d.day, `Guest number ${plain(n)} came in on a night of ${line}.`);
    if (m.c.revenue >= SIX_FIGURES && m.c.revenue - d.revenue < SIX_FIGURES) earn("takings_100k", d.day, `${line}.`);
    // streaks
    m.run.prof = d.profit > 0 ? m.run.prof + 1 : 0;
    const full = seats > 0 && d.covers >= seats * 2;
    m.run.full = full ? m.run.full + 1 : 0;
    if (m.run.prof > 0 && better(m.rec.prof, m.run.prof)) m.rec.prof = [d.day, m.run.prof];
    if (m.run.full > 0 && better(m.rec.full, m.run.full)) m.rec.full = [d.day, m.run.full];
    // records
    if (better(m.rec.best, d.profit) && d.profit > 0) m.rec.best = [d.day, d.profit, d.covers];
    if (better(m.rec.busy, d.covers)) m.rec.busy = [d.day, d.covers];
    if (d.covers >= RAVE_GUESTS && better(m.rec.rated, Math.round(d.averageRating * 100))) m.rec.rated = [d.day, Math.round(d.averageRating * 100), d.covers];
    if (d.walkouts === 0 && better(m.rec.clean, d.covers)) m.rec.clean = [d.day, d.covers];
    // the night's milestones
    if (d.profit > 0) earn("first_profit", d.day, `${line}.`);
    if (m.run.prof >= WEEK) earn("profit_week", d.day, `Night ${WEEK} in a row: ${line}.`);
    if (d.profit >= BIG_NIGHT) earn("night_500", d.day, `${line}.`);
    if (d.profit >= HUGE_NIGHT) earn("night_2000", d.day, `${line}.`);
    if (full) earn("full_house", d.day, `${plain(d.covers)} guests through ${seats} seats.`);
    if (d.averageRating >= RAVE_RATING && d.covers >= RAVE_GUESTS) earn("rave_night", d.day, `${d.averageRating.toFixed(1)}★ from ${plain(d.covers)} guests.`);
    const critic = d.reviews.find((r) => r.source === "critic" && r.rating >= 4);
    if (critic) earn("critic", d.day, `${critic.rating}★${critic.dishId ? `, about the ${dishName(content, critic.dishId)}` : ""}.`);
    const spread = soldDishes(d);
    if (spread >= MENU_SPREAD) earn("full_menu", d.day, `${spread} different dishes went out.`);
    for (const [id, x] of Object.entries(d.perDish ?? {})) {
      if (x.plated >= 5 && x.qualityMean >= PLATE_PERFECT) earn("plate_90", d.day, `${dishName(content, id)}: ${x.plated} plates at ${Math.round(x.qualityMean)} on average.`);
      if (isCustomDishId(id) && x.sold > 0) earn("invented_sold", d.day, `${dishName(content, id)}: ${x.sold} sold.`);
      const total = m.c.dish[id] ?? 0;
      if (total >= 100 && total - x.sold < 100) earn("dish_100", d.day, `Plate 100 of the ${dishName(content, id)}.`);
      if (total >= 500 && total - x.sold < 500) earn("dish_500", d.day, `Plate 500 of the ${dishName(content, id)}.`);
    }
    if (mine > 0) earn("hands_first", d.day, `${mine} plate${mine === 1 ? "" : "s"} by you.`);
    if (m.c.mine >= 100 && m.c.mine - mine < 100) earn("hands_100", d.day, `${mine} plates by you that night.`);
    if (d.decor?.fitted.length) earn("decor_first", d.day, `The fitters were in: ${d.decor.fitted.length} new thing${d.decor.fitted.length === 1 ? "" : "s"}.`);
  }
  // State the book reads tonight. The day is when it can be known, else tonight (or "before the book began").
  const tonight = backfill && history.length > 1 ? -1 : last;
  const at = (day: number | undefined) => (day !== undefined && day >= m.from ? day : tonight);
  const s = game.staff;
  if (s.length) { const f = s.reduce((a, b) => (b.hiredDay < a.hiredDay ? b : a)); earn("first_hire", at(f.hiredDay), `${f.name} joined as ${f.role === "bar" ? "bar staff" : `a ${f.role}`}.`); }
  if (ROLES_ALL.every((r) => s.some((x) => x.role === r))) earn("full_team", tonight, `${s.length} on the team.`);
  const level = (n: number) => s.find((x) => Object.values(x.tracks ?? {}).some((l) => (l ?? 0) >= n));
  const l1 = level(1); if (l1) earn("trained", tonight, `${l1.name} passed a level.`);
  const l3 = level(3); if (l3) earn("master", tonight, `${l3.name} reached level 3.`);
  const old = s.find((x) => game.day - x.hiredDay >= YEAR_DAYS);
  if (old) earn("lifer", at(old.hiredDay + YEAR_DAYS), `${old.name}, with you since day ${old.hiredDay + 1}.`);
  const rs = regs(c);
  const joined = rs.filter((x) => x.joined !== undefined).sort((a, b) => a.joined! - b.joined!);
  if (joined[0]) earn("regular_first", at(joined[0].joined), `${joined[0].def.name} started coming back.`);
  const good = joined.flatMap((x) => x.done.filter((b) => b.beat > 0 && b.good).map((b) => ({ x, b }))).sort((a, b) => a.b.day - b.b.day)[0];
  if (good) earn("vip_good", at(good.b.day), `${good.x.def.name} got their order.`);
  const done = joined.filter((x) => !x.open && x.done.some((b) => b.beat >= REGULAR_BEATS)).map((x) => ({ x, day: maxOf(x.done.map((b) => b.day)) })).sort((a, b) => a.day - b.day)[0];
  if (done) earn("regular_story", at(done.day), `${done.x.def.name}'s story, start to finish.`);
  if (rs.length > 0 && joined.length === rs.length) earn("regulars_all", tonight, `${rs.length} regulars.`);
  const clip = meta.voices?.clip;
  if (clip !== undefined && clip <= game.day) earn("clipping", at(clip), "Framed, on the wall.");
  if (game.reputation.popularity >= 80) earn("popular_80", tonight, `Popularity ${Math.floor(game.reputation.popularity)}.`);
  if (game.reputation.prestige >= 60) earn("prestige_60", tonight, `Prestige ${Math.floor(game.reputation.prestige)}.`);
  if (game.cash >= RAINY_DAY && !backfill) earn("cash_10k", tonight, `${money(game.cash)} in the bank.`);
  if (game.loan.principal > 0 && game.loan.remaining <= 0) earn("loan_paid", tonight, `${money(game.loan.principal)}, all paid back.`);
  if (meta.brand) earn("brand_set", tonight, "Your own logo, colours and uniform.");
  if (DECOR_SLOTS.every((k) => game.decor?.slots[k] !== undefined)) earn("decor_all", tonight, `All ${DECOR_SLOTS.length} parts of the room.`);
  if (game.tables.length >= content.balance.maxTables) earn("tables_max", tonight, `${game.tables.length} tables, ${seatsOf(game)} seats.`);
  const top = topDish(m);
  if (backfill && top && top[1] >= 100) earn("dish_100", -1, "");
  if (backfill && top && top[1] >= 500) earn("dish_500", -1, "");
  const inv = (meta.customDishes ?? []).filter((x) => x.firstSoldDay !== undefined).sort((a, b) => a.firstSoldDay! - b.firstSoldDay!)[0];
  if (inv) earn("invented_sold", at(inv.firstSoldDay), `${inv.name} found a customer.`);
  if (meta.fork.chosen) earn("fork", at(meta.fork.chosenDay), meta.fork.chosen === "empire" ? "You chose the Empire." : "You chose the Stars.");
  const e = meta.empire;
  if (e && e.sites.filter((x) => x.status === "open").length >= 2) earn("empire_two", tonight, `${e.sites.filter((x) => x.status === "open").length} sites trading.`);
  if (e && e.mealsServedTotal >= 1_000_000) earn("empire_million", tonight, `${plain(e.mealsServedTotal)} meals served.`);
  const st = meta.stars;
  if (st) {
    const hist = st.guides.michelin.history;
    const one = hist.find((g) => g.after >= 1);
    if (st.guides.michelin.stars >= 1 || one) earn("stars_one", at(one?.day), "The guide gave you a star.");
    const three = hist.find((g) => g.after >= 3);
    if (st.guides.michelin.stars >= 3 || three) earn("stars_three", at(three?.day), "Three stars.");
  }
  if (meta.win?.won) earn("ending", at(meta.win.day), meta.win.title);
  // The last hands-on score is this evening's (it is cleared when service starts).
  const sh = meta.shiftSummary;
  if (sh && !backfill && last >= 0) {
    if (better(m.rec.shift, sh.points)) m.rec.shift = [last, Math.round(sh.points), sh.stars];
    if (sh.plates + sh.served > 0 && better(m.rec.quick, Math.round(sh.speedPct))) m.rec.quick = [last, Math.round(sh.speedPct)];
    if (sh.stars === 3) earn("hands_3star", last, `${Math.round(sh.points)} points as ${sh.role === "bar" ? "bar staff" : `the ${sh.role}`}.`);
  }
  addYears(m, history, last);
  m.day = Math.max(m.day, last);
  return { memo: m, fresh };
}

// ── reading the book ──
export interface MsEntry { def: MilestoneDef; got?: [number, string] | undefined; reward?: Reward | undefined; progress?: [number, number, string] | undefined }

/** Does the book show this one at all (a path's milestones only on that path, or once earned)? */
const shown = (c: MsCtx, d: MilestoneDef, m: MilestonesMemo | undefined) =>
  !d.path || m?.got[d.id] !== undefined || (d.path === "empire" ? !!c.meta.empire : !!c.meta.stars);

export function bookOf(c: MsCtx): { entries: MsEntry[]; earned: number; total: number } {
  const m = c.meta.milestones;
  const entries = MILESTONES.filter((d) => shown(c, d, m)).map((def): MsEntry => {
    const got = m?.got[def.id];
    const p = !got && !def.hidden ? def.progress?.(c, m) : undefined;
    return { def, got, reward: rewardOf(def.id), ...(p ? { progress: [Math.min(p[0], p[1]), p[1], p[2]] as [number, number, string] } : {}) };
  });
  return { entries, earned: entries.filter((x) => x.got).length, total: entries.length };
}

/** "612 of 1,000 guests" / "£312 of £500". */
export function progressText(p: [number, number, string]): string {
  const [have, need, what] = p;
  return what === "pence" ? `${money(have)} of ${money(need)}` : `${plain(have)} of ${plain(need)} ${what}`;
}

/**
 * Next up: at most `n` milestones she's honestly close to (a quarter of the way or more), closest first. Hidden ones
 * never appear, and the counts are the real ones.
 */
export function nextUp(c: MsCtx, n = 3): (MsEntry & { progress: [number, number, string]; share: number })[] {
  return bookOf(c).entries
    .filter((x): x is MsEntry & { progress: [number, number, string] } => !x.got && !!x.progress && x.progress[1] > 0)
    .map((x) => ({ ...x, share: x.progress[0] / x.progress[1] }))
    .filter((x) => x.share >= 0.25 && x.share < 1)
    .sort((a, b) => b.share - a.share || (a.def.id < b.def.id ? -1 : 1))
    .slice(0, n);
}

/**
 * Round 15 (D) → the Today card (builder A's): one optional morning row, the milestone she's closest to when she's at
 * least halfway there. Pure; returns undefined on day 1, in a career or a daily challenge, or with nothing close.
 * `title` is the milestone's name, `text` says how far and what's left, `group` is for an icon. Lives in this lazy
 * chunk: call it from the Today card's own lazy code (or `import("../lib/milestones")`).
 */
export function nextMilestoneHint(state: GameState, meta: MsCtx["meta"]): { id: string; title: string; text: string; have: number; need: number; group: MsGroup } | undefined {
  if (meta.mode !== "owner" || meta.challenge || state.day < 1) return undefined;
  const top = nextUp({ game: state, meta }, 1)[0];
  if (!top || top.share < 0.5) return undefined;
  const [have, need, what] = top.progress;
  const left = what === "pence" ? money(need - have) : plain(need - have);
  return { id: top.def.id, title: top.def.title, text: `${progressText(top.progress)}: ${left} to go. ${top.def.text}`, have, need, group: top.def.group };
}

/** Milestones earned on `day` (tonight's line on the Evening), in book order. */
export const earnedOn = (m: MilestonesMemo | undefined, day: number): MilestoneDef[] =>
  MILESTONES.filter((d) => m?.got[d.id]?.[0] === day);

/** The toast for a fold's `fresh` list: one line however many came in. */
export function toastText(fresh: readonly string[]): string | undefined {
  const t = fresh.map((id) => BY_ID.get(id)?.title).filter((x): x is string => !!x);
  if (!t.length) return undefined;
  return `🎉 In the book: ${t[0]}${t.length > 1 ? ` and ${t.length - 1} more` : ""}`;
}

/** The book's most-loved dish (most plates sold, lifetime). */
export const mostLoved = (m: MilestonesMemo | undefined): { dishId: string; name: string; plates: number } | undefined => {
  const t = topDish(m);
  return t ? { dishId: t[0], name: dishName(content, t[0]), plates: t[1] } : undefined;
};

/** A regular's whole story for the records page: the first who finished, else the furthest along. */
export function regularRecord(c: MsCtx): { name: string; job: string; joined: number; last: number; chapters: number; good: number; finished: boolean } | undefined {
  const rs = regs(c).filter((x) => x.joined !== undefined);
  if (!rs.length) return undefined;
  const score = (x: RegularState) => x.done.filter((b) => b.beat > 0).length;
  const fin = (x: RegularState) => !x.open && x.done.some((b) => b.beat >= REGULAR_BEATS);
  const pick = [...rs].sort((a, b) => Number(fin(b)) - Number(fin(a)) || score(b) - score(a) || a.joined! - b.joined!)[0]!;
  return { name: pick.def.name, job: pick.def.job, joined: pick.joined!, last: maxOf(pick.done.map((b) => b.day)), chapters: score(pick), good: pick.done.filter((b) => b.beat > 0 && b.good).length, finished: fin(pick) };
}

/** The year that ended tonight (the evening of day 365, 730, …), if any. */
export const yearEndingOn = (day: number): number | undefined => ((day + 1) % YEAR_DAYS === 0 && day >= 0 ? (day + 1) / YEAR_DAYS : undefined);

/** Milestones earned inside year `y`. */
export const earnedInYear = (m: MilestonesMemo | undefined, y: number): MilestoneDef[] =>
  MILESTONES.filter((d) => { const g = m?.got[d.id]; return !!g && g[0] >= (y - 1) * YEAR_DAYS && g[0] < y * YEAR_DAYS; });
