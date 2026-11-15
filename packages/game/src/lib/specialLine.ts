/**
 * Round 15 (A): the evening's one honest line about the day's special (Evening.tsx; main chunk, so it stays tiny).
 * The numbers are sim-core's DayResult.special: plates sold, its usual on an ordinary day, its margin, the nudge.
 */
import type { DaySpecial } from "@full-plate/sim-core";
import { formatPence } from "./format";

/** The evening's one honest line about the special (null on a day without one). */
export function specialNightLine(r: { special?: DaySpecial }, name: (id: string) => string): string | null {
  const s = r.special;
  if (!s) return null;
  const dish = name(s.dishId);
  if (s.off) return `Today's special, the ${dish}, never made it onto the board: the larder couldn't make one.`;
  const usual = s.usual !== undefined ? `, against about ${Math.round(s.usual)} on an ordinary day` : "";
  // Round 15 review (A × B): a comped plate was eaten but paid nothing; the margin already counts it at no takings.
  const comped = s.comped ? ` (${s.comped} of them comped)` : "";
  const sold = (s.soldOut ? `sold out at ${s.sold}` : `sold ${s.sold}`) + comped;
  const money = s.sold ? ` (${formatPence(s.margin, { whole: true })} over its food cost${s.markup ? `, at +${s.markup}%` : ""})` : "";
  const after = s.board === "stale" ? " Too many days in a row: the regulars have gone off it." : s.nudge > 0 ? " People noticed it sell out." : s.nudge < 0 ? " Not many takers: people noticed that too." : "";
  return `Today's special, the ${dish}: ${sold}${usual}${money}.${after}`;
}
