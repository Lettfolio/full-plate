/**
 * Round 15 (D): what a few milestones unlock — cosmetic only, nothing bought and no effect on play: three logo pictures
 * for the brand kit, one uniform style (it dresses the floor, the hands-on shift and the portraits like any other) and a
 * gold edge for the postcard. Just the table and a lookup on the save's memo; no React, no data, so the brand editor and
 * the postcard (both lazy) can ask without pulling in the book itself.
 */
import type { MilestonesMemo } from "../state/paths";

export type RewardKind = "motif" | "uniform" | "frame";
export interface Reward { kind: RewardKind; value: string; label: string; milestone: string }

export const REWARDS: readonly Reward[] = [
  { kind: "motif", value: "trophy", label: "Trophy (logo picture)", milestone: "night_500" },
  { kind: "motif", value: "heart", label: "Heart (logo picture)", milestone: "regular_story" },
  { kind: "motif", value: "crown", label: "Crown (logo picture)", milestone: "fork" },
  { kind: "uniform", value: "bistro", label: "Bistro uniform: waistcoat and long apron", milestone: "full_team" },
  { kind: "frame", value: "gold", label: "Gold edge for postcards", milestone: "rave_night" },
];

/** The rewards a memo has earned (an empty list without a memo). */
export function unlocked(memo: MilestonesMemo | undefined, kind?: RewardKind): Reward[] {
  const got = memo?.got ?? {};
  return REWARDS.filter((r) => (kind === undefined || r.kind === kind) && got[r.milestone] !== undefined);
}

/** The reward a milestone gives, if any. */
export const rewardOf = (milestone: string): Reward | undefined => REWARDS.find((r) => r.milestone === milestone);
