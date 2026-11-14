/**
 * Round 15 (E): the challenge board's document shape — `fpb/<uid>` — and the check every reader applies to it, kept
 * apart from lib/challengeBoard.ts so the owner's Shared space panel can test documents without loading the sim.
 */
import { cleanNick } from "../state/share";
import { COUNTS } from "./coop/limits";

export const BOARD_KIND = "fp-board";
export const boardPath = (uid: string): string => `fpb/${uid}`;

export interface BoardEntry { s: number; f: number; c: number; m: boolean }
export interface BoardDoc { id: string; nick: string; d: Record<string, BoardEntry> }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const UID = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One player's board document, as a reader accepts it (shape only; a day's checks are challengeBoard.ts `rowsFor`). */
export function checkBoardDoc(id: string, raw: unknown): BoardDoc | null {
  const o = obj(raw);
  if (!UID.test(id) || o.kind !== BOARD_KIND || o.v !== 1) return null;
  const days = Object.entries(obj(o.d));
  if (days.length > COUNTS.boardDays) return null; // more days than the game keeps: not a document it wrote
  const d: Record<string, BoardEntry> = {};
  for (const [date, v] of days) {
    const e = obj(v);
    if (!DATE.test(date) || !Number.isInteger(e.s) || !Number.isInteger(e.f) || !Number.isInteger(e.c)) return null;
    d[date] = { s: e.s as number, f: e.f as number, c: e.c as number, m: e.m === 1 };
  }
  return { id, nick: cleanNick(o.nick), d };
}
