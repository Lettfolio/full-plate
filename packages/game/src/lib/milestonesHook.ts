import { useEffect, useRef } from "react";
import type { GameState } from "@full-plate/sim-core";
import type { MilestonesMemo, PathMeta } from "../state/paths";
import { prefsStorage } from "./storage";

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
  // Review (D × E): a moment noted with no owner game open (a co-op guest comes in from the title screen) waits in
  // storage for the next owner game whose book has started; one with a game open is noted at once.
  const ready = on && !!meta.milestones;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  useEffect(() => {
    if (!ready) return;
    for (const id of takePending()) noteRef.current(id);
  }, [ready]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    // a game whose book has started takes the moment now; otherwise it stays pending until the book starts
    const h = (e: Event) => { const id = (e as CustomEvent<unknown>).detail; if ((id === "friends_share" || id === "friends_coop") && readyRef.current) { noteRef.current(id); takePending(); } };
    window.addEventListener(NOTE_EVENT, h);
    return () => window.removeEventListener(NOTE_EVENT, h);
  }, []);
}

const NOTE_EVENT = "fp:milestone";
const PENDING_KEY = "full-plate:msPending";
type FriendId = "friends_share" | "friends_coop";

/** Review: the friends moments still waiting for a game (at most the two ids; anything else in storage is ignored). */
function takePending(): FriendId[] {
  try {
    const st = prefsStorage();
    const raw = st.getItem(PENDING_KEY);
    if (raw === null) return [];
    st.removeItem(PENDING_KEY);
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (["friends_share", "friends_coop"] as const).filter((id) => v.includes(id)) : [];
  } catch { return []; }
}
function putPending(id: FriendId): void {
  try {
    const st = prefsStorage();
    let have: unknown = [];
    try { have = JSON.parse(st.getItem(PENDING_KEY) ?? "[]"); } catch { /* corrupt: start again */ }
    const list = Array.isArray(have) ? have.filter((x): x is FriendId => x === "friends_share" || x === "friends_coop") : [];
    if (!list.includes(id)) list.push(id);
    st.setItem(PENDING_KEY, JSON.stringify(list));
  } catch { /* storage blocked or full: the moment is only noted if a game is open */ }
}

/**
 * Round 15 (D): the two friends milestones have nothing in the save to be worked out from, so the friends screens
 * say when one happens: `noteFriendMoment("share")` once a share succeeds, `noteFriendMoment("coop")` when a co-op day
 * ends with a friend. Safe anywhere (no-op without a window); the reducer ignores it in a challenge, a career or a
 * game whose book hasn't started.
 */
export function noteFriendMoment(kind: "share" | "coop"): void {
  const id: FriendId = kind === "share" ? "friends_share" : "friends_coop";
  putPending(id); // cleared again by an open game's listener
  try { window.dispatchEvent(new CustomEvent(NOTE_EVENT, { detail: id })); } catch { /* no window */ }
}
