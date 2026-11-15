/**
 * Round 15 (F): the hands-on skill levels on the game side — personal bests per role and level, which levels are
 * unlocked, the level the player picked for real shifts, and which new mechanics she has already met (the slow-motion
 * first run). Bests live in two places: this device (lib/storage prefs) and the save (`PathMeta.handsOnBests`, so they
 * travel with a save file or the account); the screens show the better of the two. Nothing here touches the sim.
 *
 * Unlocks: Line opens with ★★ at Trainee, Head with ★★ at Line — per role, from any shift (practice included).
 */
import { LEVEL_NAMES, type HandsOnRole, type Mechanic, type ShiftLevel, type ShiftSummary } from "@full-plate/handson";
import type { StorageLike } from "../lib/storage";
import { accountHas, noteMarked } from "../lib/onboardFlags";

export interface Best { points: number; stars: 0 | 1 | 2 | 3; streak: number }
/** Keyed `${role}:${level}` ("chef:0" … "bar:2"). */
export type Bests = Partial<Record<string, Best>>;

export const ROLES: readonly HandsOnRole[] = ["chef", "server", "bar"];
export const ROLE_WORD: Record<HandsOnRole, string> = { chef: "Cook", server: "Serve", bar: "Bar" };
export const bestKey = (role: HandsOnRole, level: ShiftLevel): string => `${role}:${level}`;
export const BEST_KEYS: readonly string[] = ROLES.flatMap((r) => [0, 1, 2].map((l) => `${r}:${l}`));

const BESTS_KEY = "full-plate:handson:bests:v1";
const levelKey = (role: HandsOnRole) => `full-plate:handson:level:v1:${role}`;
/** Mechanics met: on the onboarding prefix, so the account mirror (prefsSync) carries them to another device. */
export const mechanicKey = (m: Mechanic): string => `full-plate:onboard:v1:mech:${m}`;

const int = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;

/** One best, checked (a hand-edited device value or save field never gets in malformed). */
export function cleanBest(v: unknown): Best | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const points = int(o.points, 0, 1e7), stars = int(o.stars, 0, 3), streak = int(o.streak, 0, 1e5);
  return points === undefined || stars === undefined || streak === undefined ? undefined : { points, stars: stars as Best["stars"], streak };
}

export function cleanBests(v: unknown): Bests {
  const out: Bests = {};
  if (!v || typeof v !== "object") return out;
  for (const k of BEST_KEYS) { const b = cleanBest((v as Record<string, unknown>)[k]); if (b) out[k] = b; }
  return out;
}

export function readBests(storage: StorageLike | undefined): Bests {
  try { const raw = storage?.getItem(BESTS_KEY); return raw ? cleanBests(JSON.parse(raw)) : {}; } catch { return {}; }
}

export function writeBests(storage: StorageLike | undefined, bests: Bests): void {
  try { storage?.setItem(BESTS_KEY, JSON.stringify(bests)); } catch { /* full or blocked: the save still has them */ }
}

/** The better of two tables, field by field. */
export function mergeBests(a: Bests | undefined, b: Bests | undefined): Bests {
  const out: Bests = {};
  for (const k of BEST_KEYS) {
    const x = a?.[k], y = b?.[k];
    if (!x && !y) continue;
    out[k] = { points: Math.max(x?.points ?? 0, y?.points ?? 0), stars: Math.max(x?.stars ?? 0, y?.stars ?? 0) as Best["stars"], streak: Math.max(x?.streak ?? 0, y?.streak ?? 0) };
  }
  return out;
}

export interface Recorded { bests: Bests; newBest: boolean; unlocked?: ShiftLevel }

/** Fold one finished (or running) shift into the table. Only a shift played at a level, with points, counts. */
export function recordShift(bests: Bests, summary: Pick<ShiftSummary, "role" | "points" | "stars" | "level" | "breakdown">): Recorded {
  if (summary.level === undefined || !(summary.points > 0)) return { bests, newBest: false };
  const k = bestKey(summary.role, summary.level);
  const was = bests[k];
  const before = unlockedLevel(bests, summary.role);
  const now: Best = {
    points: Math.max(was?.points ?? 0, Math.max(0, Math.round(summary.points))),
    stars: Math.max(was?.stars ?? 0, summary.stars) as Best["stars"],
    streak: Math.max(was?.streak ?? 0, summary.breakdown?.best ?? 0),
  };
  const next = { ...bests, [k]: now };
  const after = unlockedLevel(next, summary.role);
  return { bests: next, newBest: !!was && summary.points > was.points || (!was && summary.points > 0), ...(after > before ? { unlocked: after } : {}) };
}

/** The highest level open to this role: Line after ★★ at Trainee, Head after ★★ at Line. */
export function unlockedLevel(bests: Bests | undefined, role: HandsOnRole): ShiftLevel {
  if ((bests?.[bestKey(role, 1)]?.stars ?? 0) >= 2) return 2;
  if ((bests?.[bestKey(role, 0)]?.stars ?? 0) >= 2) return 1;
  return 0;
}

/** What opens the next level, in words ("Head opens with ★★ at Line"). */
export function unlockLine(bests: Bests | undefined, role: HandsOnRole): string | undefined {
  const top = unlockedLevel(bests, role);
  return top >= 2 ? undefined : `${LEVEL_NAMES[top + 1]} opens with ★★ at ${LEVEL_NAMES[top]}`;
}

/** The level picked for real shifts, never above what's unlocked. */
export function chosenLevel(storage: StorageLike | undefined, role: HandsOnRole, bests: Bests | undefined): ShiftLevel {
  let v: number | undefined;
  try { v = int(Number(storage?.getItem(levelKey(role))), 0, 2); } catch { v = undefined; }
  return Math.min(v ?? 0, unlockedLevel(bests, role)) as ShiftLevel;
}

export function chooseLevel(storage: StorageLike | undefined, role: HandsOnRole, level: ShiftLevel): void {
  try { storage?.setItem(levelKey(role), String(level)); } catch { /* blocked: this visit only */ }
}

export function mechanicSeen(storage: StorageLike | undefined, m: Mechanic): boolean {
  if (accountHas(mechanicKey(m))) return true;
  try { return storage?.getItem(mechanicKey(m)) === "1"; } catch { return false; }
}

export function markMechanic(storage: StorageLike | undefined, m: Mechanic): void {
  try { storage?.setItem(mechanicKey(m), "1"); } catch { /* blocked: shown slowly again next visit */ }
  noteMarked(mechanicKey(m));
}

/** Slow motion for a mechanic's first run: the shift (and the restaurant with it) runs at this share of real time. */
export const SLOW_MO = 0.4;

/** "★★☆". */
export const starText = (n: number): string => `${"★".repeat(n)}${"☆".repeat(3 - n)}`;
