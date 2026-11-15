/**
 * Round 15 (E): the friends' board for the daily challenge (lib/challengeBoard.ts has the design). Shown on the
 * challenge's intro and score screens; nothing at all where there is no db (GitHub Pages, signed out, an older
 * platform). Opt-in: "Join the board" puts the nickname and the best score of each day on it; Leave takes them off.
 * Read on open and on Refresh (at most every 30 s), never live: a board is one list read, not a subscription.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { bestFor, prettyDate } from "../lib/challenge";
import {
  hasPending, isOn, leaveBoard, postable, postBests, readBoard, retryPending, rowsFor, saveNick, savedNick, setOn, windowDates, type BoardDoc, type PostResult,
} from "../lib/challengeBoard";
import { cleanNick, link, NICK_MAX, nickInput, type Link, type SDb } from "../state/share";

/** The least time between two reads of the board (a Refresh tap sooner waits). */
export const REFRESH_MS = 30_000;

const POSTED: Record<PostResult, string | null> = {
  posted: "Your best is on the board.",
  same: null,
  queued: "Couldn't reach the board: your score goes up the next time it can.",
  refused: "This link only lets you look, so your score can't go on the board (ask for Contributor access).",
  full: "The shared space is full, so your score couldn't go on the board.",
  error: "That didn't go through. Try again in a moment.",
};

export function ChallengeBoard({ today }: { today: string }) {
  const [conn, setConn] = useState<Link | null>(null);
  const [docs, setDocs] = useState<BoardDoc[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [on, setOnState] = useState(isOn);
  const [nick, setNick] = useState(savedNick);
  const [day, setDay] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const lastRead = useRef(0);
  const dates = windowDates(today);

  const read = useCallback(async (l: { db: SDb; uid: string }) => {
    lastRead.current = Date.now();
    try { setDocs(await readBoard(l)); setProblem(null); }
    catch { setProblem("Can't reach the board just now."); }
  }, []);

  // connect; post my bests if I'm on the board (one read of my document, at most one write); then read the board
  useEffect(() => {
    let live = true;
    void link().then(async (l) => {
      if (!live) return;
      setConn(l);
      if ("off" in l) return;
      const n = savedNick();
      if (isOn() && n) {
        const r = (await (retryPending(l, n, today) ?? postBests(l, n, today)).catch(() => "error" as const));
        if (live && POSTED[r]) setNote(POSTED[r]);
      }
      if (live) await read(l);
    });
    return () => { live = false; };
  }, [today, read]);

  // back online with a score waiting: its one more try
  useEffect(() => {
    if (!conn || "off" in conn) return;
    const back = () => {
      const n = savedNick();
      const p = n && isOn() ? retryPending(conn, n, today, true) : null;
      if (p) void p.then((r) => { if (POSTED[r]) setNote(POSTED[r]); return read(conn); });
    };
    addEventListener("online", back);
    return () => removeEventListener("online", back);
  }, [conn, today, read]);

  if (!conn || "off" in conn) return null; // no db: no board (and nothing said: the challenge works without it)
  const l = conn;

  const join = async () => {
    const n = cleanNick(nick);
    if (!n) { setNote("Pick a nickname first: it's what your friends see."); return; }
    saveNick(n); setOn(true); setOnState(true); setBusy(true); setNote(null);
    const r = await postBests(l, n, today).catch(() => "error" as const);
    setNote(r === "same" ? (postable(today).length ? null : "You're on the board. Your best each day goes up when you finish a challenge.") : POSTED[r]);
    if (r === "refused" || r === "full") { setOn(false); setOnState(false); }
    await read(l);
    setBusy(false);
  };
  const leave = async () => {
    setConfirmLeave(false); setBusy(true); setNote(null);
    try { await leaveBoard(l); setOnState(false); setNote("You're off the board. Your scores have gone from it."); }
    catch { setNote("That didn't go through. Try again in a moment."); }
    await read(l);
    setBusy(false);
  };
  const refresh = () => { if (Date.now() - lastRead.current >= REFRESH_MS) void read(l); else setNote("The board was read a moment ago."); };

  const date = dates[day]!;
  const shown = docs ? rowsFor(docs, date, l.uid, { myFp: bestFor(date)?.fp }) : null;
  const left = shown ? shown.refused.ceiling + shown.refused.version + shown.refused.build : 0;
  const mineUp = shown?.rows.some((r) => r.me) ?? false;

  return (
    <section className="card challenge__board" aria-labelledby="ch-board" data-testid="challenge-board">
      <h2 id="ch-board" className="challenge__h"><Icon name="people" size={22} />Friends' board</h2>
      <p className="xs muted">What each friend's game reported for the day's challenge. Nobody checks a score; ones that can't be real are left out.</p>
      <div className="row challenge__boardday" role="group" aria-label="Which day">
        <button type="button" className="iconbtn iconbtn--tap" onClick={() => setDay((d) => Math.min(dates.length - 1, d + 1))} disabled={day >= dates.length - 1} aria-label="The day before"><Icon name="back" size={20} /></button>
        <span className="spacer challenge__boarddate" aria-live="polite">{day === 0 ? "Today" : prettyDate(date)}</span>
        <button type="button" className="iconbtn iconbtn--tap" onClick={() => setDay((d) => Math.max(0, d - 1))} disabled={day === 0} aria-label="The day after"><Icon name="forward" size={20} /></button>
      </div>
      {problem ? (
        <p className="small callout" role="status">{problem} <button type="button" className="btn btn--ghost btn--tap" onClick={() => void read(l)}>Try again</button></p>
      ) : !shown ? (
        <p className="small muted">Reading the board…</p>
      ) : shown.rows.length ? (
        <ol className="challenge__list challenge__boardlist">
          {shown.rows.map((r) => (
            <li key={r.id} className={r.me ? "is-today" : undefined}>
              <span className="challenge__lname">{r.nick || "A friend"}{r.me ? " (you)" : ""}{r.met ? " ✓" : ""}</span>
              <b className="challenge__lscore">{r.score.toLocaleString("en-GB")}</b>
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">Nobody's on the board for {day === 0 ? "today" : "that day"} yet.</p>
      )}
      {left > 0 && <p className="xs muted" data-testid="board-left-out">{left} score{left === 1 ? "" : "s"} left out: more than that day's challenge can give, or from another version of the game.</p>}
      {on ? (
        <div className="row row--wrap challenge__boardme">
          <span className="small spacer">You're on the board as <b>{savedNick() || "you"}</b>{mineUp || day !== 0 ? "" : hasPending() ? " (your score is waiting to go up)" : ""}.</span>
          {confirmLeave ? (
            <>
              <button type="button" className="btn btn--tap" onClick={() => setConfirmLeave(false)}>Stay on</button>
              <button type="button" className="btn btn--ghost btn--tap btn--danger-text" disabled={busy} onClick={() => void leave()}>Yes, take me off</button>
            </>
          ) : (
            <button type="button" className="btn btn--ghost btn--tap" disabled={busy} onClick={() => setConfirmLeave(true)}>Leave the board</button>
          )}
        </div>
      ) : (
        <form className="stack stack--sm" onSubmit={(e) => { e.preventDefault(); void join(); }}>
          <p className="small muted">Join, and your nickname and your best score each day go on this list for everyone who can open the game. Leave any time.</p>
          <div className="row row--wrap">
            <label className="field spacer">
              <span className="field__label">Your nickname <span className="muted">(letters and numbers, up to {NICK_MAX})</span></span>
              <input className="input" value={nick} maxLength={NICK_MAX} autoComplete="off" placeholder="e.g. Sam" onChange={(e) => setNick(nickInput(e.target.value))} />
            </label>
            <button type="submit" className="btn btn--tap" disabled={busy}>{busy ? "Joining…" : "Join the board"}</button>
          </div>
        </form>
      )}
      <div className="row">
        {note && <p className="small spacer" role="status">{note}</p>}
        <button type="button" className="btn btn--ghost btn--tap challenge__refresh" onClick={refresh}>Refresh</button>
      </div>
    </section>
  );
}
export default ChallengeBoard;
