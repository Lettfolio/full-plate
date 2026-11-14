/**
 * Round 15 (E): the owner's Shared space panel (lazy, from Settings › Shared space). One read of each of the four
 * per-player prefixes when it opens (and on Look again); Remove deletes that player's listable documents after a
 * second tap. Players are shown by the nickname they chose (never an account name) and what they have stored.
 */
import { useCallback, useEffect, useState } from "react";
import { link } from "../state/share";
import { removePlayer, surveySpace, type SpacePlayer } from "../lib/coop/space";
import { CAPS } from "../lib/coop/limits";
import "./sharedspace.css";

const WHAT: Record<string, string> = { pub: "share marker", visits: "reviews", coopMe: "co-op marker", board: "board scores" };
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} kB`);

export function SharedSpacePanel() {
  const [players, setPlayers] = useState<SpacePlayer[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(async () => {
    setProblem(null);
    const l = await link();
    if ("off" in l) { setProblem("The shared space can only be reached from claude.ai."); return; }
    try { setPlayers(await surveySpace(l)); } catch { setProblem("Couldn't read the shared space just now."); }
  }, []);
  useEffect(() => { void look(); }, [look]);

  const remove = async (p: SpacePlayer) => {
    setConfirm(null); setBusy(true); setNote(null);
    const l = await link();
    if (!("off" in l)) {
      const r = await removePlayer(l, p);
      setNote(r.refused ? `Removed ${r.removed}; ${r.refused} couldn't be (only the game's owner can remove other people's).` : `Removed ${r.removed} document${r.removed === 1 ? "" : "s"}.`);
      await look();
    }
    setBusy(false);
  };

  if (problem) return <p className="small callout" role="status">{problem}</p>;
  if (!players) return <p className="small muted">Reading the shared space…</p>;
  const total = players.reduce((a, p) => a + p.bytes, 0);
  return (
    <div className="stack stack--sm sharedspace__panel" data-testid="shared-space">
      <p className="small">{players.length} player{players.length === 1 ? "" : "s"} · {kb(total)} in their markers, reviews and board scores.</p>
      {players.length > 0 && (
        <ul className="sharedspace__list">
          {players.map((p) => (
            <li key={p.id} className={`sharedspace__item${p.flagged ? " is-flagged" : ""}`}>
              <span className="small sharedspace__who"><b>{p.nick || "No nickname"}</b>{p.me ? " (you)" : ""}</span>
              <span className="xs muted sharedspace__docs">
                {p.docs.map((d) => `${WHAT[d.kind] ?? d.kind} ${kb(d.bytes)}${d.ok ? "" : d.bytes > CAPS[d.kind] ? " (too big)" : " (not the game's)"}`).join(" · ")}
              </span>
              {confirm === p.id ? (
                <span className="row">
                  <button type="button" className="btn btn--tap" onClick={() => setConfirm(null)}>Keep</button>
                  <button type="button" className="btn btn--ghost btn--tap btn--danger-text" disabled={busy} onClick={() => void remove(p)}>Yes, remove</button>
                </span>
              ) : (
                <button type="button" className="btn btn--ghost btn--tap" disabled={busy} onClick={() => setConfirm(p.id)} aria-label={`Remove ${p.nick || "this player"}'s documents`}>Remove…</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="xs muted">Removing takes away their share marker (their codes stop opening anything until they share again), their reviews, co-op marker and board scores. Shared snapshots and co-op days sit under names only their codes give, so they can't be listed here.</p>
      <div className="row">
        {note && <p className="small spacer" role="status">{note}</p>}
        <button type="button" className="btn btn--ghost btn--tap" disabled={busy} onClick={() => void look()}>Look again</button>
      </div>
    </div>
  );
}
export default SharedSpacePanel;
