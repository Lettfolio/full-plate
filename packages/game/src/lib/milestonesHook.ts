import { useEffect, useRef } from "react";
import type { GameState } from "@full-plate/sim-core";
import type { MilestonesMemo, PathMeta } from "../state/paths";

/**
 * Round 15 (D): after each day ends (an owner's game, not a daily challenge, never during service), the lazy book
 * chunk (lib/milestones.ts) folds the new day into `meta.milestones` and hands it to the reducer with at most one
 * toast. Main chunk: just this and `noteFriendMoment`. A save without a book is back-filled the first time.
 */
export function useMilestonesMemo(
  game: GameState | null, meta: PathMeta,
  put: (memo: MilestonesMemo, toast?: string) => void,
  note: (id: "friends_share" | "friends_coop") => void,
): void {
  const on = !!game && game.phase !== "service" && meta.mode === "owner" && !meta.challenge;
  const last = on ? game!.history.at(-1)?.day ?? -1 : -1;
  const have = meta.milestones?.day ?? -1;
  useEffect(() => {
    if (!game || last < 0 || have >= last) return;
    let live = true;
    void import("./milestones").then((m) => {
      if (!live) return;
      const r = m.milestonesFrom({ game, meta }, meta.milestones);
      put(r.memo, m.toastText(r.fresh));
    }, () => {});
    return () => { live = false; };
  }, [last, have]); // eslint-disable-line react-hooks/exhaustive-deps
  const noteRef = useRef(note);
  noteRef.current = note;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const h = (e: Event) => { const id = (e as CustomEvent<unknown>).detail; if (id === "friends_share" || id === "friends_coop") noteRef.current(id); };
    window.addEventListener(NOTE_EVENT, h);
    return () => window.removeEventListener(NOTE_EVENT, h);
  }, []);
}

const NOTE_EVENT = "fp:milestone";

/**
 * Round 15 (D): the two friends milestones have nothing in the save to be worked out from, so the friends screens
 * say when one happens: `noteFriendMoment("share")` once a share succeeds, `noteFriendMoment("coop")` when a co-op day
 * ends with a friend. Safe anywhere (no-op without a window); the reducer ignores it in a challenge, a career or a
 * game whose book hasn't started.
 */
export function noteFriendMoment(kind: "share" | "coop"): void {
  try { window.dispatchEvent(new CustomEvent(NOTE_EVENT, { detail: kind === "share" ? "friends_share" : "friends_coop" })); } catch { /* no window */ }
}
