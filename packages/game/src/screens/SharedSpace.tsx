/**
 * Round 15 (E): Settings › Shared space — only for the artifact's own owner (`user.isOwner()`). Lists every player who
 * has a document in the shared space (share marker, reviews, co-op marker, board), how many and how big, flags the
 * ones over the game's caps or not written by the game, and removes a player's documents on a confirmed tap. Lazy.
 * lib/coop/space.ts says what the rules let it list and remove (and what they don't).
 */
import { Suspense, useEffect, useState } from "react";
import { lazyRetry } from "../lib/lazyRetry";
import { runtime } from "../state/saveStore";

const Panel = lazyRetry(() => import("./SharedSpacePanel").then((m) => ({ default: m.SharedSpacePanel })));

/** The row in Settings: nothing at all unless this viewer owns the artifact. */
export function SharedSpaceRow() {
  const [owner, setOwner] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!runtime()) return; // GitHub Pages: no shared space
    let live = true;
    void import("../lib/coop/space").then((m) => m.viewerIsOwner()).then((o) => { if (live) setOwner(o); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!owner) return null;
  return (
    <div className="sheet__row sharedspace">
      <span className="sheet__label">Shared space <span className="xs muted">(you own this game, so only you see this)</span></span>
      {open ? <Suspense fallback={<p className="small muted">Opening…</p>}><Panel /></Suspense> : <button type="button" className="btn btn--tap" onClick={() => setOpen(true)}>Look at what friends have stored</button>}
    </div>
  );
}
