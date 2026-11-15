/**
 * Round 15 (F): skill levels, the rhythm (streaks, misses explained in five words) and the end-of-shift breakdown.
 *
 * Opt-in: a session created without `level` never reads anything here (the Round 3–14 shift, its golden scores and
 * the co-op guest's shift are untouched). With a level, the shift asks for different things, not just more speed:
 *
 * | | Trainee | Line | Head |
 * |---|---|---|---|
 * | timing windows | as before | tighter | tighter still |
 * | mods on slips ("no onions", "nut-free", "small") | — | some | more |
 * | chef: a garnish tap when plating | — | yes | yes |
 * | chef: a second pan (two same-method tickets at once) | — | — | yes |
 * | bar: layered pours (two lines) | — | — | yes |
 * | trays: server / bar plates in hand | 3 / 2 | 3 / 2 | 4 / 3 |
 *
 * Everything sent to the sim stays where it was bounded before: a plate's quality is execution (0..1) × the dish's
 * ceiling, and a mod or a garnish can only lower execution; speed bonuses stay 0..1; drops cost what they always cost.
 * Combo points only change the shift's own points (stars are clamped 0..3 by the career sim).
 */
import type { KitchenTicket } from "@full-plate/sim-core";
import type { HandsOnRole, HandsOnSession } from "./types";

export type ShiftLevel = 0 | 1 | 2;
export const LEVELS: readonly ShiftLevel[] = [0, 1, 2];
export const LEVEL_NAMES = ["Trainee", "Line", "Head"] as const;

export interface LevelRules {
  /** × the cook band's half width. */
  band: number;
  /** × the chop (and garnish) window. */
  chop: number;
  /** Pour quality falls this much per unit of fill off the line (the old shift: 4). */
  pourSlope: number;
  /** Seconds of full speed bonus: a chef's ticket age, a server's plate on the pass (the old shift: 30 / 8). */
  chefFull: number;
  serveFull: number;
  /** Share of tickets that carry a mod. */
  mods: number;
  garnish: boolean;
  pairs: boolean;
  layered: boolean;
  /** Plates in hand: server, bar (the chef always carries one dish, or a pair). */
  carry: { server: number; bar: number };
  /** Practice busy-ness (the fixture's arrival pressure) per role: more tickets in flight. */
  busy: Record<HandsOnRole, number>;
}

export const LEVEL_RULES: readonly LevelRules[] = [
  { band: 1, chop: 1, pourSlope: 4, chefFull: 30, serveFull: 8, mods: 0, garnish: false, pairs: false, layered: false, carry: { server: 3, bar: 2 }, busy: { chef: 0.75, server: 1, bar: 1 } },
  { band: 0.82, chop: 0.86, pourSlope: 4.6, chefFull: 26, serveFull: 7, mods: 0.3, garnish: true, pairs: false, layered: false, carry: { server: 3, bar: 2 }, busy: { chef: 0.85, server: 1.2, bar: 1.2 } },
  { band: 0.68, chop: 0.74, pourSlope: 5.2, chefFull: 22, serveFull: 6, mods: 0.42, garnish: true, pairs: true, layered: true, carry: { server: 4, bar: 3 }, busy: { chef: 1, server: 1.4, bar: 1.4 } },
];

export const rulesFor = (s: HandsOnSession): LevelRules | undefined => (s.opts.level === undefined ? undefined : LEVEL_RULES[s.opts.level]);

/** What the player must do differently for one ticket. */
export type Mod =
  | { kind: "skip"; word: "onions" | "cheese" | "nuts" }   // chef: a red mark on the board — leave it out
  | { kind: "allergy"; word: "nut-free" }                   // server: the plate travels alone
  | { kind: "size"; word: "small" | "large"; line: number }; // bar: its own line on the glass

const SKIPS = ["onions", "cheese", "nuts"] as const;

/** FNV-1a over a string: a ticket's mod is a pure function of (session seed, ticket id), never an RNG draw. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The mod a ticket carries for this role at this level (undefined: none, or no level). */
export function modFor(s: HandsOnSession, t: Pick<KitchenTicket, "id" | "dishId">, drink: boolean): Mod | undefined {
  const r = rulesFor(s);
  if (!r || !r.mods) return undefined;
  const h = hash32(`${s.opts.modSeed ?? 0}:${t.id}`);
  const roll = (h % 1000) / 1000;
  if (s.role === "chef") return !drink && roll < r.mods ? { kind: "skip", word: SKIPS[(h >>> 10) % SKIPS.length]! } : undefined;
  if (s.role === "server") return !drink && roll < r.mods * 0.7 ? { kind: "allergy", word: "nut-free" } : undefined;
  if (!drink || roll >= r.mods) return undefined;
  return (h >>> 10) % 2 ? { kind: "size", word: "large", line: 0.9 } : { kind: "size", word: "small", line: 0.5 };
}

/** A short tag for a mod (slips, prompts). */
export const modTag = (m: Mod): string => (m.kind === "skip" ? `no ${m.word}` : m.word);

/** Does this drink get two lines (Head)? A pure function of the ticket, like mods. */
export function layeredFor(s: HandsOnSession, ticketId: string): boolean {
  const r = rulesFor(s);
  return !!r?.layered && hash32(`L${s.opts.modSeed ?? 0}:${ticketId}`) % 2 === 0;
}

// ───────────────────────── the rhythm ─────────────────────────

export type MissCause = "late" | "mod" | "drop" | "timing";

export interface Rhythm {
  /** Clean tickets in a row now, and the best run this shift. */
  streak: number;
  best: number;
  clean: number;
  late: number;
  mod: number;
  drop: number;
  timing: number;
  /** The last thing the rhythm said (a miss in five words, or a streak milestone), for the HUD. */
  last?: { text: string; good: boolean; at: number };
}

export const emptyRhythm = (): Rhythm => ({ streak: 0, best: 0, clean: 0, late: 0, mod: 0, drop: 0, timing: 0 });

/** Combo points for a clean ticket: 2 × the streak, at most 20. */
/**
 * What counts as a miss: a plate or drink is late when its speed bonus is all but gone (a chef's ticket ≈ 80 s old at
 * Trainee), a served plate when it sat on the pass long enough to lose two thirds of its bonus; the timing misses
 * when execution is under these.
 */
export const MISS_AT = { lateCook: 0.15, lateServe: 0.35, timing: 0.8, pourTiming: 0.75, wrongSize: 0.7 } as const;

export const comboPoints = (streak: number): number => 2 * Math.min(streak, 10);

/** Streaks worth a cheer (and a buzz). */
export const MILESTONES = [5, 10, 15, 20, 30, 40, 50];

/** Every miss in five words or fewer (a test counts them). */
export const MISS_TEXT = {
  lateChef: "Late — that ticket waited ages",
  lateServe: "Food cooled on the pass",
  burnt: "Burnt — let go much sooner",
  over: "Overdone — let go sooner",
  under: "Pale — hold a bit longer",
  chops: "Missed the knife marks",
  garnish: "Garnish missed the mark",
  short: "Short — pour a touch more",
  full: "Too full — stop sooner",
  topUp: "Never topped it up",
  crossed: "Allergy plate shared a tray",
  dropped: "Dropped — mind the walls",
  binned: "Binned — that cost food",
  overflow: "Overflowed — let go sooner",
  skip: (word: string) => `It said no ${word}!`,
  size: (word: string) => `It said a ${word} one!`,
} as const;

// ───────────────────────── mechanics met for the first time ─────────────────────────

/** A mechanic a level adds. The game slows the first one down (practice's slow-motion first run) and names it. */
export type Mechanic = "skip" | "garnish" | "pair" | "size" | "layer" | "allergy";

export const MECHANIC_LINE: Record<Mechanic, string> = {
  skip: "New: a red mark means leave it out — let the knife pass it.",
  garnish: "New: garnish — tap once as the slider crosses the mark.",
  pair: "New: a second pan — two tickets for the same pan cook together.",
  size: "New: small or large — pour to that glass's own line.",
  layer: "New: two lines — let go on the first, then hold again to top up.",
  allergy: "New: an allergy plate travels alone — empty your tray first.",
};

/** The level mechanic in play right now (an action, what she holds, or what USE would do), if any. */
export function mechanicNow(s: HandsOnSession): Mechanic | undefined {
  if (s.opts.level === undefined) return undefined;
  const a = s.activeAction;
  if (a?.verb === "chop" && a.skip !== undefined) return "skip";
  if (a?.verb === "plate" && a.marks) return "garnish";
  if (a?.verb === "pour" && a.line2 !== undefined) return "layer";
  if (a?.verb === "pour" && a.mod) return "size";
  const c = s.carrying;
  if (c && "also" in c && c.also) return "pair";
  if (c?.kind === "plates" && c.plates.some((p) => p.mod)) return "allergy";
  return undefined;
}

// ───────────────────────── the breakdown ─────────────────────────

export interface Breakdown {
  level: ShiftLevel;
  clean: number;
  best: number;
  late: number;
  mod: number;
  drop: number;
  timing: number;
}

export function breakdownOf(s: HandsOnSession): Breakdown | undefined {
  const r = s.rhythm;
  if (s.opts.level === undefined || !r) return undefined;
  return { level: s.opts.level, clean: r.clean, best: r.best, late: r.late, mod: r.mod, drop: r.drop, timing: r.timing };
}

/** "2 late · 1 wrong mod · 1 dropped" (or "nothing — a clean shift"). */
export function costLine(b: Breakdown): string {
  const parts = [
    b.late ? `${b.late} late` : "", b.mod ? `${b.mod} wrong mod${b.mod > 1 ? "s" : ""}` : "", b.drop ? `${b.drop} dropped` : "",
    b.timing ? `${b.timing} off the timing` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "nothing — a clean shift";
}

/** The one thing to try next time, from what cost the most (mods first: they are the level's own lesson). */
export function tryNext(b: Breakdown, role: HandsOnRole, fallback: string): string {
  const worst = (["mod", "late", "drop", "timing"] as const).reduce((w, k) => (b[k] > b[w] ? k : w), "mod" as MissCause);
  if (!b[worst]) return b.level < 2 ? `No misses at all — keep that rhythm, and ★★ here opens ${LEVEL_NAMES[b.level + 1]}.` : "No misses at Head. Go for a longer streak.";
  if (worst === "mod") {
    return role === "chef" ? "Read the slip first: a red mark on the board means leave it out — let the knife pass it."
      : role === "server" ? "Allergy plates travel alone: serve what you're holding, then fetch the nut-free plate on its own."
      : "Small and large glasses have their own line on the glass — let go on that one, not the usual one.";
  }
  if (worst === "late") {
    return role === "chef" ? (b.level >= 2 ? "Work the rail oldest first, and pair two tickets for the same pan when you can." : "Work the rail oldest first: grab the left-most slip before anything newer.")
      : role === "server" ? "Go straight to the pass when a plate is up — it cools fast. Clear tables on the way back."
      : "Pour first, then carry: drinks waiting on the bar go flat while you clear tables.";
  }
  return fallback;
}
