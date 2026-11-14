/**
 * Round 15 (E): today's challenge among friends — a board of the best score each player's game reported, per day, for
 * today and the seven days before. Lazy: only the challenge screens import it.
 *
 * Where it lives: each player writes ONE document, `fpb/<their id>` (the `db` rules let only them, or the artifact's
 * owner, write it: scripts/lib/dbRules.ts), holding their nickname and their best score for each of the last 8 days:
 *
 *   { kind: "fp-board", v: 1, nick: "Sam", d: { "2026-11-14": { s: 2310, f: 87, c: 2, m: 1 }, … } }
 *     s: score · f: the scenario's fingerprint (lib/challenge.ts fingerprintOf) · c: CHALLENGE_VERSION · m: goal met
 *
 * So the board has one row per person per day by construction, the author of a row is the id in its PATH, and nobody
 * can touch anybody else's row. It is opt-in ("Join the board"), and Leave deletes the document.
 *
 * Names: the nickname the player already chose for visiting (letters, digits and spaces, ≤ 16; state/share.ts
 * cleanNick), not the account's display name. Round 15 decision: the `user` capability's "profile" scope would put
 * real names (a child's included) in front of everyone who can open the artifact and add a directory search the game
 * doesn't need; a nickname shows only what its player typed, and only ids and that nickname are stored.
 *
 * Trust: a score is what the player's own game reported — a code is not a proof (S14-6) — so the board says exactly
 * that, and refuses what can't be real: a score over the day's ceiling (`ceilingOf`), another scenario version, a
 * fingerprint other than mine for that day (a different build: not comparable), dates outside the window, a document
 * over its cap or malformed (lib/coop/limits.ts; refused once per page session, then skipped).
 *
 * Offline: a post that can't get through is kept (one per day, the best) and tried once more when the board next opens
 * or the browser says it is back online — never on a timer, so there is no retry storm.
 */
import { CHALLENGE_VERSION, ceilingOf, dateOfDayNumber, dayNumber, MAX_SCORE, allBests, type Best } from "./challenge";
import type { ChallengeMeta } from "../state/paths";
import { capWrite, COUNTS, usableRows } from "./coop/limits";
import { cleanNick, errCode, type SDb, type SDocSnap } from "../state/share";
import { prefsStorage } from "./storage";
import { BOARD_KIND, boardPath, checkBoardDoc, type BoardDoc } from "./boardDoc";

export { BOARD_KIND, boardPath, checkBoardDoc, type BoardDoc, type BoardEntry } from "./boardDoc";
/** Today and the seven days before. */
export const BOARD_DAYS = COUNTS.boardDays;
export const NICK_KEY = "full-plate:nick:v1";
const ON_KEY = "full-plate:board:v1:on";
const PENDING_KEY = "full-plate:board:v1:pending";
const CEIL_KEY = "full-plate:board:v1:ceil";

/** The dates on the board, newest first. */
export function windowDates(today: string): string[] {
  const t = dayNumber(today);
  return Array.from({ length: BOARD_DAYS }, (_, i) => dateOfDayNumber(t - i));
}
const inWindow = (date: string, today: string): boolean => { const d = dayNumber(today) - dayNumber(date); return /^\d{4}-\d{2}-\d{2}$/.test(date) && d >= 0 && d < BOARD_DAYS; };

// ── the ceiling: the most a day's challenge can give ──
/** A bill is never counted above this in any challenge built so far (1.5× a guest's spend; Round 14 G6): a loose bound. */
const LOOSE_FAIR = 10_000;
/** The ceiling for a day whose restaurant this device hasn't built: every seat full twelve times, bills at £100. */
export const LOOSE_CEILING = ceilingOf({ fair: LOOSE_FAIR } as ChallengeMeta);
/** Remember the exact ceiling of a day this device built (the challenge screens call it). */
export function noteCeiling(c: ChallengeMeta): void {
  try {
    const all = obj(JSON.parse(prefsStorage().getItem(CEIL_KEY) ?? "{}"));
    const next = Object.fromEntries([...Object.entries(all).filter(([d, v]) => d !== c.date && typeof v === "number"), [c.date, ceilingOf(c)]].sort((a, b) => String(b[0]).localeCompare(String(a[0]))).slice(0, BOARD_DAYS));
    prefsStorage().setItem(CEIL_KEY, JSON.stringify(next));
  } catch { /* storage blocked: the loose ceiling applies */ }
}
export function ceilingFor(date: string): number {
  try { const v = obj(JSON.parse(prefsStorage().getItem(CEIL_KEY) ?? "{}"))[date]; if (typeof v === "number" && v > 0) return Math.min(v, LOOSE_CEILING); } catch { /* blocked */ }
  return LOOSE_CEILING;
}

// ── reading ──
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export interface BoardRow { id: string; nick: string; score: number; met: boolean; me: boolean }
export interface BoardDay { date: string; rows: BoardRow[]; refused: { ceiling: number; version: number; build: number } }
/**
 * The rows for `date`, best first: one per player (their document's entry for that day). Refused, and counted: a score
 * outside 0…the day's ceiling, another scenario version, a fingerprint other than mine (when I have one for that day).
 */
export function rowsFor(docs: readonly BoardDoc[], date: string, me: string, opts: { myFp?: number | undefined; ceiling?: number } = {}): BoardDay {
  const ceiling = opts.ceiling ?? ceilingFor(date);
  const refused = { ceiling: 0, version: 0, build: 0 };
  const rows: BoardRow[] = [];
  for (const doc of docs) {
    const e = doc.d[date];
    if (!e) continue;
    if (e.c !== CHALLENGE_VERSION) { refused.version++; continue; }
    if (e.s < 0 || e.s > Math.min(ceiling, MAX_SCORE)) { refused.ceiling++; continue; }
    if (opts.myFp !== undefined && e.f !== opts.myFp) { refused.build++; continue; }
    rows.push({ id: doc.id, nick: doc.nick, score: e.s, met: e.m, me: doc.id === me });
  }
  rows.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return { date, rows, refused };
}

/** Every board document (at most 200 players), oversized or malformed ones refused once per page session. */
export async function readBoard(l: { db: SDb }, timeoutMs = 10_000): Promise<BoardDoc[]> {
  const got = l.db.collection("fpb").limit(200).get();
  const docs = await new Promise<SDocSnap[]>((resolve, reject) => {
    const t = setTimeout(() => reject({ code: "unavailable" }), timeoutMs);
    got.then((s) => { clearTimeout(t); resolve(s.docs); }, (e) => { clearTimeout(t); reject(e); });
  });
  return usableRows(l.db, "fpb", "board", docs, checkBoardDoc);
}

// ── joining, posting, leaving ──
export const isOn = (): boolean => { try { return prefsStorage().getItem(ON_KEY) === "1"; } catch { return false; } };
export function setOn(on: boolean): void { try { if (on) prefsStorage().setItem(ON_KEY, "1"); else prefsStorage().removeItem(ON_KEY); } catch { /* blocked: this visit only */ } }
export const savedNick = (): string => { try { return cleanNick(prefsStorage().getItem(NICK_KEY) ?? ""); } catch { return ""; } };
export function saveNick(n: string): void { try { prefsStorage().setItem(NICK_KEY, cleanNick(n)); } catch { /* fine */ } }

/** My bests worth posting: this scenario version, a fingerprint, in the window, under the day's ceiling. */
export function postable(today: string, bests: readonly Best[] = allBests()): Best[] {
  return bests.filter((b) => b.v === CHALLENGE_VERSION && b.fp !== undefined && inWindow(b.date, today) && b.score >= 0 && b.score <= ceilingFor(b.date));
}

/** My document with these bests merged in (the better score per day kept), days outside the window dropped. */
export function mergedBody(mine: BoardDoc | null, bests: readonly Best[], nick: string, today: string): Record<string, unknown> {
  const d: Record<string, { s: number; f: number; c: number; m?: 1 }> = {};
  for (const [date, e] of Object.entries(mine?.d ?? {})) if (inWindow(date, today) && e.c === CHALLENGE_VERSION) d[date] = { s: e.s, f: e.f, c: e.c, ...(e.m ? { m: 1 as const } : {}) };
  for (const b of bests) {
    if (!inWindow(b.date, today)) continue;
    const have = d[b.date];
    if (!have || b.score > have.s || have.f !== b.fp) d[b.date] = { s: Math.round(b.score), f: b.fp ?? 0, c: CHALLENGE_VERSION, ...(b.met ? { m: 1 as const } : {}) };
  }
  const days = Object.keys(d).sort().reverse().slice(0, BOARD_DAYS);
  return { kind: BOARD_KIND, v: 1, nick: cleanNick(nick), d: Object.fromEntries(days.map((k) => [k, d[k]])) };
}

export type PostResult = "posted" | "same" | "queued" | "refused" | "full" | "error";
/** Waiting to go up: the bests a failed post carried (one per day). */
function readPending(): Best[] {
  try { const v = JSON.parse(prefsStorage().getItem(PENDING_KEY) ?? "[]"); return Array.isArray(v) ? (v as Best[]).filter((b) => b && typeof b.date === "string" && typeof b.score === "number").slice(0, BOARD_DAYS) : []; } catch { return []; }
}
function writePending(bs: readonly Best[]): void {
  try { if (bs.length) prefsStorage().setItem(PENDING_KEY, JSON.stringify(bs.slice(0, BOARD_DAYS))); else prefsStorage().removeItem(PENDING_KEY); } catch { /* blocked */ }
}
export const hasPending = (): boolean => readPending().length > 0;

/** Posts in flight this page session (one at a time), and whether the queued post has had its one retry. */
let inflight: Promise<PostResult> | null = null;
let retried = false;
/** Tests: a new page session. */
export function resetBoardSession(): void { inflight = null; retried = false; }

/**
 * Put my bests on the board: one read of my own document, then one write — only if something changed. A transient
 * failure keeps the bests to try once more (`retryPending`); a refused write (a Viewer) or a full database doesn't.
 */
export function postBests(l: { db: SDb; uid: string }, nick: string, today: string, bests: readonly Best[] = postable(today)): Promise<PostResult> {
  if (inflight) return inflight;
  const run = (async (): Promise<PostResult> => {
    const want = [...bests, ...readPending()].filter((b) => inWindow(b.date, today));
    if (!want.length) return "same";
    try {
      const ref = l.db.doc(boardPath(l.uid));
      const s = await ref.get();
      const mine = s.exists ? checkBoardDoc(l.uid, s.data()) : null;
      const body = mergedBody(mine, want, nick, today);
      const before = mine ? JSON.stringify(mergedBody(mine, [], mine.nick, today)) : "";
      if (before === JSON.stringify(body)) { writePending([]); return "same"; }
      capWrite("board", body);
      await ref.set(body);
      writePending([]);
      return "posted";
    } catch (e) {
      const c = errCode(e);
      if (c === "invalid_argument" || c === "too_big") { writePending([]); return "refused"; }
      if (c === "quota_exceeded") { writePending([]); return "full"; }
      // offline or a busy platform: keep the best per day for one more try later
      const keep = new Map<string, Best>();
      for (const b of want) { const k = keep.get(b.date); if (!k || b.score > k.score) keep.set(b.date, b); }
      writePending([...keep.values()]);
      return "queued";
    }
  })();
  inflight = run;
  void run.finally(() => { if (inflight === run) inflight = null; });
  return run;
}
/** The one more try a queued post gets (when the board opens again, or the browser comes back online). */
export function retryPending(l: { db: SDb; uid: string }, nick: string, today: string, again = false): Promise<PostResult> | null {
  if (!hasPending() || (retried && !again)) return null;
  retried = true;
  return postBests(l, nick, today, []);
}

/** Leave the board: my document goes (and nothing is posted again until I join again). */
export async function leaveBoard(l: { db: SDb; uid: string }): Promise<void> {
  setOn(false);
  writePending([]);
  await l.db.doc(boardPath(l.uid)).delete();
}
