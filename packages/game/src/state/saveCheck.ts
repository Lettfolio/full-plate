/**
 * Round 11 (red-team S1–S4, S10): every save that comes in — a save file, the account copy, the device cache — goes
 * through one schema per save type before the game touches it: sim-core's GameState, sim-career's, sim-empire's and
 * sim-stars' states, and the envelope's PathMeta here (parked Empire sites are GameStates too). A save that fails is
 * refused with the child-readable "That save file is damaged."; one that passes comes back cleaned (names stripped of
 * bidi / zero-width / control characters and capped, unknown top-level keys dropped).
 *
 * Also here: the account header's schema (saveCloud.ts drops headers that fail it) and the size limits. A lazy module
 * (the "saveCheck" chunk, with the validators): the main chunk never carries it.
 */
import {
  anyJson, arr, bool, day, fail, id, int, money, name, num, obj, oneOf, opt, rec, SchemaError, str, text, tryCheck, type Check,
} from "@full-plate/sim-core/schema";
import { validateGameState } from "@full-plate/sim-core/validate";
import { handoverSchema, ownerPerksSchema, validateCareerState } from "@full-plate/sim-career/validate";
import { validateEmpireState, validateParkedSite } from "@full-plate/sim-empire/validate";
import { starsGuideResult, starsVisit, validateStarsState } from "@full-plate/sim-stars/validate";
import { customRef, deserialize, serialize } from "../sim";
import {
  checkCustomDish, cleanDishName, CUSTOM_COURSES, CUSTOM_ICONS, CUSTOM_MAX_INGREDIENTS, CUSTOM_MAX_PER_GAME, CUSTOM_MAX_RECORDS, CUSTOM_MIN_INGREDIENTS,
  CUSTOM_PRICE_MAX, CUSTOM_PRICE_MIN, CUSTOM_QTY_MAX, CUSTOM_QTY_MIN, isCustomDishId, isLive, REFINE_PROSE, REFINE_SUFFIXES,
} from "@full-plate/content";
import type { CustomDish } from "../lib/customDish";
import { decodeSave, type Loaded } from "./save";
import { BRAND_RE } from "../lib/brandCode";
import { MILESTONE_IDS } from "../lib/milestones";
import { FORK_DAY, QUICK_FORK_DAY, type PathMeta } from "./paths";
import { CHUNK_SIZE, MAX_CHUNKS, MAX_PACKED, type CloudHeader } from "./saveStore";

export { SchemaError };
export const DAMAGED = "That save file is damaged.";

const n = num();

/**
 * Round 12 (F): an invented dish — every field typed and range-checked, the name cleaned like a restaurant's, then the
 * content package's own recipe check (ids `custom:…`, 2–5 distinct ingredients from the list, quantities in steps).
 */
const customDishShape = obj<CustomDish>({
  id, name: name(64), course: oneOf(...CUSTOM_COURSES), icon: oneOf(...CUSTOM_ICONS),
  ingredients: arr(obj({ id, qty: num(CUSTOM_QTY_MIN, CUSTOM_QTY_MAX) }, false), CUSTOM_MAX_INGREDIENTS, CUSTOM_MIN_INGREDIENTS),
  createdDay: day, sold: int(0, 1e9), firstSoldDay: opt(day),
  // Round 13 (D): house price, rested, version, old version of, deleted, refined (Stars).
  price: opt(int(CUSTOM_PRICE_MIN, CUSTOM_PRICE_MAX)), resting: opt(bool), v: opt(int(2, 99)), oldOf: opt(id), deleted: opt(bool),
  refined: opt(obj({ season: int(0, 1e5), suffix: int(0, REFINE_SUFFIXES.length - 1), prose: int(0, REFINE_PROSE.length - 1) }, false)),
}, false);
const customDish: Check<CustomDish> = (v, at) => {
  const d = customDishShape(v, at);
  d.name = cleanDishName(d.name);
  const problems = checkCustomDish(d, customRef);
  return problems.length ? fail(at, problems[0]!) : d;
};
const command: Check = obj({ type: id }, anyJson);

/** Round 15 (D): the book of firsts (MilestonesMemo, paths.ts). A bad one is dropped (it rebuilds), never the save. */
const msRec: Check = (v, at) => {
  if (!Array.isArray(v) || v.length < 2 || v.length > 3) return fail(at, "not a record");
  return v.map((x, i) => int(i === 0 ? -1 : -1e12, 1e12)(x, `${at}[${i}]`));
};
const msDay = int(-1, 1e6);
export const milestonesSchema = obj({
  v: oneOf(1), seed: int(0, 0xffffffff), day: msDay, from: int(0, 1e6),
  got: rec((v, at) => {
    if (!Array.isArray(v) || v.length !== 2) return fail(at, "not an entry");
    return [msDay(v[0], `${at}[0]`), str(120)(v[1], `${at}[1]`)];
  }, 100),
  c: obj({ covers: int(0, 1e12), revenue: int(0, 1e15), open: int(0, 1e6), mine: int(0, 1e9), dish: rec(int(0, 1e9), 500) }, false),
  run: obj({ prof: int(0, 1e6), full: int(0, 1e6) }, false),
  rec: rec(msRec, 20, oneOf("best", "busy", "rated", "clean", "full", "prof", "shift", "quick")),
  years: opt(arr(obj({
    y: int(1, 10_000), from: int(0, 1e7), open: int(0, 400), covers: int(0, 1e9), revenue: int(-1e15, 1e15), profit: int(-1e15, 1e15), rating: int(0, 500),
    best: opt(msRec), busy: opt(msRec),
    dish: opt((v, at) => (Array.isArray(v) && v.length === 2 ? [id(v[0], `${at}[0]`), int(0, 1e9)(v[1], `${at}[1]`)] : fail(at, "not a dish"))),
  }, false), 2000)),
}, false);
const empireEvent = obj({ day, kind: id, text, tone: oneOf("good", "bad", "info", "money"), siteId: opt(id), cityId: opt(id), regionId: opt(id) });

/** PathMeta without the three sims' states (they have their own schemas). */
const metaSchema = obj<Omit<PathMeta, "career" | "empire" | "stars">>({
  mode: oneOf("owner", "career"),
  careerEvents: arr(anyJson, 1000),
  ownerCommands: arr(command, 1000),
  ownerMorning: arr(command, 1000),
  ownerPerks: opt(ownerPerksSchema),
  handover: opt(handoverSchema),
  handoverSeen: opt(bool),
  fork: obj({ offered: bool, firstOfferDay: opt(day), snoozeUntil: opt(day), chosen: opt(oneOf("empire", "stars")), chosenDay: opt(day) }),
  empireEvents: arr(empireEvent, 1000),
  // Round 11: a parked site is sim-empire's ParkedSite (C), or in older saves a whole serialised GameState; each is
  // checked below by its own schema.
  parked: opt(rec((v, at) => (typeof v === "string" ? str(8_000_000)(v, at) : obj({ v: oneOf(1) }, anyJson)(v, at)), 1000)),
  starsEvents: arr(anyJson, 1000),
  pendingGuide: opt(obj({ result: starsGuideResult, visits: arr(starsVisit, 500) })),
  win: opt(obj({
    kind: oneOf("empire_meals", "empire_regions", "dynasty", "el_bulli", "handed_back"), won: bool, day, title: text,
    text: arr(text, 100), dismissed: opt(bool),
  })),
  handsOn: opt(anyJson),
  // Round 11 (D, U11): a save made mid-shift while playing hands-on goes back into hands-on play on load.
  handsOnResume: opt(obj({ role: oneOf("chef", "server", "bar"), jumpIn: bool })),
  shiftSummary: opt(obj({
    role: oneOf("chef", "server", "bar"), points: n, stars: oneOf(0, 1, 2, 3), plates: n, meanQuality: n, speedPct: n,
    served: n, cleared: n, payments: n, drops: n, dropCost: money, lines: arr(obj({ label: text, value: text }), 100), tip: text,
  })),
  // Round 15 (F): hands-on personal bests per role and level (screens/handsonLevels.ts); unknown keys refused.
  handsOnBests: opt(rec(obj({ points: int(0, 1e7), stars: oneOf(0, 1, 2, 3), streak: int(0, 1e5) }, false), 9,
    oneOf("chef:0", "chef:1", "chef:2", "server:0", "server:1", "server:2", "bar:0", "bar:1", "bar:2"))),
  lastPathDay: day,
  morningDay: opt(day),
  // Round 12 (B): the brand code; a malformed one is dropped below (the name's default brand shows instead).
  brand: opt(str(80)),
  // Round 12 (C): Quick year, the chapter cards, a daily challenge's start.
  forkDay: opt(int(QUICK_FORK_DAY, FORK_DAY)),
  chapterSeen: opt(int(0, 12)),
  challenge: opt(obj({ date: (v, at) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fail(at, "not a date")), startDay: day, startCash: money, startPopularity: n, target: n,
    v: opt(int(1, 99)), template: opt(oneOf("rescue", "rush", "inspector", "walkout", "rival", "festival")), fair: opt(money), fp: opt(int(0, 255)), guests: opt(int(0, 100_000)), loan0: opt(money), prev: opt(num(-1e9, 1e9)) })),
  // Round 12 (F): invented dishes and the cookbook's last folded day.
  customDishes: opt(arr(customDish, CUSTOM_MAX_RECORDS)),
  cookbookDay: opt(day),
  // Round 13 (D): the cookbook's order and edit count; the regulars' memo (VoicesMemo, paths.ts).
  cookbookOrder: opt(arr(id, CUSTOM_MAX_RECORDS)),
  cookbookRev: opt(int(0, 1e9)),
  voices: opt(obj({
    v: oneOf(1), seed: int(0, 0xffffffff), day, clip: opt(day),
    regs: arr(obj({
      id, joined: opt(day),
      done: arr((v, at) => {
        if (!Array.isArray(v) || v.length < 3 || v.length > 4) return fail(at, "not a beat");
        const [b, d, g, dish] = v as unknown[];
        return [int(0, 9)(b, `${at}[0]`), day(d, `${at}[1]`), oneOf(0, 1)(g, `${at}[2]`), ...(dish === undefined || dish === null ? [] : [id(dish, `${at}[3]`)])];
      }, 10),
      open: opt(obj({ beat: int(1, 9), dishId: id, weekday: int(0, 6), since: day, from: day, triedDay: opt(day) }, false)),
    }, false), 20),
  }, false)),
  // Round 15 (D): checked on its own below (a damaged book is dropped and rebuilt from the history).
  milestones: opt(anyJson),
}, false);

/** A checked save; `repairs` says what the check fixed rather than refused (shown as a toast when a slot opens). */
export interface CheckedLoaded extends Loaded { repairs?: string[] }

/** A decoded save, checked and cleaned. Throws a SchemaError naming the first bad field. */
export function validateLoaded(l: Loaded): CheckedLoaded {
  const repairs: string[] = [];
  const game = validateGameState(l.game);
  // Round 15 review: the book is checked on its own (below), so a damaged one can't refuse the whole save
  const { career, empire, stars, milestones: book0, ...rest } = l.meta;
  const meta = metaSchema(rest, "meta") as PathMeta;
  if (book0 !== undefined) meta.milestones = book0;
  if (meta.brand !== undefined && !BRAND_RE.test(meta.brand)) delete meta.brand;
  if (meta.milestones !== undefined) {
    const book = tryCheck(milestonesSchema, meta.milestones, "meta.milestones") as PathMeta["milestones"] | null;
    if (book) meta.milestones = book;
    else { delete meta.milestones; repairs.push("The book of firsts was damaged, so it starts again from what the game remembers."); }
    // Round 15 review: a book that is ahead of the game (a day not played yet) or names milestones the game doesn't
    // have was written by hand; it starts again from the history (so no reward unlocks from it).
    const m = meta.milestones;
    if (m && (m.day > game.day || Object.entries(m.got).some(([id, [d]]) => !MILESTONE_IDS.includes(id) || d > game.day))) {
      delete meta.milestones; repairs.push("The book of firsts didn't match this game, so it starts again from what the game remembers.");
    }
  }
  if (career) meta.career = validateCareerState(career);
  if (empire) meta.empire = validateEmpireState(empire);
  if (stars) meta.stars = validateStarsState(stars);
  // Round 12 (F): every invented dish the game names is in the save's cookbook, and no recipe id is used twice.
  const mine = new Set((meta.customDishes ?? []).map((d) => d.id));
  if (mine.size !== (meta.customDishes ?? []).length) fail("meta.customDishes", "duplicate id");
  // Round 13 (D): at most 12 live recipes; an old version points at a recipe in the book; the order names only live ones.
  if ((meta.customDishes ?? []).filter(isLive).length > CUSTOM_MAX_PER_GAME) fail("meta.customDishes", "too many recipes");
  for (const d of meta.customDishes ?? []) if (d.oldOf !== undefined && (!mine.has(d.oldOf) || d.oldOf === d.id)) fail("meta.customDishes", `old version of unknown ${d.oldOf}`);
  if (meta.cookbookOrder) {
    const live = new Set((meta.customDishes ?? []).filter(isLive).map((d) => d.id));
    meta.cookbookOrder = [...new Set(meta.cookbookOrder)].filter((x) => live.has(x));
  }
  for (const dishId of [...game.menu.map((m) => m.dishId), ...(game.setMenu?.dishIds ?? [])])
    if (isCustomDishId(dishId) && !mine.has(dishId)) fail("game.menu", `unknown invented dish ${dishId}`);
  // Round 14 (C, red-team S14-10): a deleted recipe or an old version can't be cooked (the game never puts one there:
  // delete is refused while it's on a menu, a new version swaps the row). A save that has one gets the row dropped,
  // with a note, rather than refused whole — or used to get round the 12-recipe cap.
  const dead = new Set((meta.customDishes ?? []).filter((d) => !isLive(d)).map((d) => d.id));
  if (dead.size) {
    const names = new Set<string>();
    const keep = (id: string) => { if (!dead.has(id)) return true; names.add((meta.customDishes ?? []).find((d) => d.id === id)?.name ?? id); return false; };
    if (game.menu.some((m) => dead.has(m.dishId))) game.menu = game.menu.filter((m) => keep(m.dishId));
    if (game.setMenu?.dishIds.some((x) => dead.has(x))) game.setMenu = { ...game.setMenu, dishIds: game.setMenu.dishIds.filter(keep) };
    if (names.size) repairs.push(`${[...names].slice(0, 3).join(", ")}${names.size > 3 ? ` and ${names.size - 3} more` : ""} came off the menu: ${names.size === 1 ? "that recipe is" : "those recipes are"} no longer in your cookbook.`);
  }
  if (meta.parked) {
    for (const [site, s] of Object.entries(meta.parked)) {
      if (typeof s !== "string") { meta.parked[site] = validateParkedSite(s, `meta.parked.${site}`); continue; }
      let g;
      try { g = deserialize(s); } catch { return fail(`meta.parked.${site}`, "unreadable"); }
      meta.parked[site] = serialize(validateGameState(g));
    }
  }
  return repairs.length ? { game, meta, repairs } : { game, meta };
}

/** `decodeSave` + `validateLoaded`: the only way the save store turns text into a game. Throws. */
export const checkedDecode = (raw: string): CheckedLoaded => validateLoaded(decodeSave(raw));

/** The same, null instead of throwing. */
export function tryDecode(raw: string | null | undefined): CheckedLoaded | null {
  if (!raw) return null;
  try { return checkedDecode(raw); } catch { return null; }
}

const headerSchema = obj<CloudHeader>({
  kind: oneOf("save"),
  slotId: id,
  name: name(40),
  mode: oneOf("owner", "career"),
  restaurantName: name(40),
  day: int(0, 1e6),
  cash: money,
  path: oneOf("owner", "career", "empire", "stars"),
  difficulty: oneOf("cosy", "normal", "hard"),
  updatedAt: str(40),
  chunkCount: int(1, MAX_CHUNKS),
  encoding: oneOf("gzip-b64", "b64"),
  bytes: int(0, 1e9),
  packedLength: int(0, MAX_PACKED),
  hash: str(40),
  bank: oneOf("a", "b"),
  appVersion: str(20),
  hw: opt(int(0, MAX_CHUNKS)),
  backupOf: opt(id),
  archived: opt(bool),
  brand: opt(str(80)),
}, false);

/**
 * An account header, checked (S1/S10): every field its type, `chunkCount` = ⌈packedLength / CHUNK_SIZE⌉ (≥ 1, ≤ 8).
 * Null when it isn't a usable header (saveCloud.ts then ignores it and this device's copy, if any, goes back up).
 */
export function checkHeader(raw: unknown): CloudHeader | null {
  try {
    const h = headerSchema(raw, "header");
    if (h.chunkCount !== Math.max(1, Math.ceil(h.packedLength / CHUNK_SIZE))) return null;
    return h;
  } catch { return null; }
}
