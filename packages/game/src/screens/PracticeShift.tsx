/**
 * Round 15 (F): practice from My shift — a three-minute hands-on shift at any level and any role, in a stand-in
 * restaurant (the handson package's fixture: its own tables, tickets and AI colleagues). Nothing here reaches the
 * game's restaurant: the results go to the fixture, the ticks advance the fixture, and the only thing kept is the
 * personal best (this device and the save's `handsOnBests`). A mechanic met for the first time runs in slow motion
 * (HandsOnShift) instead of a page of how-to text. Its own lazy chunk (MyShift loads it on Start). The overlay is
 * `aria-modal="false"`: an aria-modal sheet holds the shift's clock (lib/modal), and this one *is* the shift.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  advanceFixture, applyResults, createFixture, LEVEL_NAMES, LEVEL_RULES, type Fixture, type HandsOnResult, type HandsOnRole, type ShiftLevel,
  type ShiftSummary,
} from "@full-plate/handson";
import { HandsOnShift } from "./HandsOnShift";
import { bestKey, mergeBests, readBests, ROLE_WORD, starText, unlockedLevel, type Bests } from "./handsonLevels";
import { prefsStorage } from "../lib/storage";
import "./handson-levels.css";

/** Seconds of a practice shift (the star bars are set for three minutes). */
export const PRACTICE_SECS = 180;
/** The stand-in restaurant changes every run (a different evening each time). */
export const PRACTICE_SEED = 20261115;

export interface PracticeProps {
  role: HandsOnRole;
  level: ShiftLevel;
  /** The save's bests (PathMeta.handsOnBests). */
  bests?: Bests;
  onBests?: (bests: Bests) => void;
  onClose: () => void;
}

const fixtureFor = (role: HandsOnRole, level: ShiftLevel, run: number): Fixture =>
  createFixture({ role, seed: PRACTICE_SEED + run * 7919 + (role === "chef" ? 0 : role === "server" ? 1 : 2), busy: LEVEL_RULES[level]!.busy[role] });

export function PracticeShift({ role: role0, level: level0, bests: saveBests, onBests, onClose }: PracticeProps) {
  const [run, setRun] = useState({ role: role0, level: level0, n: 0 });
  const fix = useRef<Fixture>(fixtureFor(role0, level0, 0));
  const [game, setGame] = useState(fix.current.state);
  const [over, setOver] = useState<{ summary: ShiftSummary; before?: number; unlockedBefore: ShiftLevel } | null>(null);
  const bests = useRef<Bests>(mergeBests(readBests(prefsStorage()), saveBests));
  const startBest = useRef(bests.current[bestKey(role0, level0)]?.points);
  const startTop = useRef(unlockedLevel(bests.current, role0));

  const runTicks = useCallback((n: number) => { fix.current = advanceFixture(fix.current, n * fix.current.tickSecs); setGame(fix.current.state); }, []);
  const sendResults = useCallback((r: HandsOnResult[]) => { fix.current = applyResults(fix.current, r); setGame(fix.current.state); }, []);
  const keep = useCallback((b: Bests) => { bests.current = b; onBests?.(b); }, [onBests]);
  const finish = useCallback((summary: ShiftSummary) => {
    setOver((o) => o ?? { summary, ...(startBest.current !== undefined ? { before: startBest.current } : {}), unlockedBefore: startTop.current });
  }, []);

  const again = (role: HandsOnRole, level: ShiftLevel) => {
    const n = run.n + 1;
    fix.current = fixtureFor(role, level, n);
    setGame(fix.current.state);
    startBest.current = bests.current[bestKey(role, level)]?.points;
    startTop.current = unlockedLevel(bests.current, role);
    setOver(null);
    setRun({ role, level, n });
  };

  return (
    <div className="practice" role="dialog" aria-modal="false" aria-label={`Practice: ${ROLE_WORD[run.role]} at ${LEVEL_NAMES[run.level]}`}>
      {!over && (
        <HandsOnShift
          key={run.n}
          game={game}
          role={run.role}
          jumpIn={false}
          practice
          level={run.level}
          shiftSeconds={PRACTICE_SECS}
          bests={bests.current}
          onBests={keep}
          runTicks={runTicks}
          sendResults={sendResults}
          onSkip={() => undefined}
          onDone={() => undefined}
          onOver={finish}
        />
      )}
      {over && <PracticeEnd {...over} role={run.role} level={run.level} bests={bests.current} onAgain={again} onClose={onClose} />}
    </div>
  );
}

function PracticeEnd({ summary, before, unlockedBefore, role, level, bests, onAgain, onClose }: {
  summary: ShiftSummary; before?: number; unlockedBefore: ShiftLevel; role: HandsOnRole; level: ShiftLevel; bests: Bests;
  onAgain: (role: HandsOnRole, level: ShiftLevel) => void; onClose: () => void;
}) {
  const top = unlockedLevel(bests, role);
  const opened = top > unlockedBefore ? top : undefined;
  const newBest = summary.points > 0 && (before === undefined || summary.points > before);
  const pb = bests[bestKey(role, level)];
  const bd = summary.breakdown;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div className="practice-end">
      <div className="practice-end__card" role="status" aria-labelledby="practice-end-h">
        <div className="panel__eyebrow">Practice · {ROLE_WORD[role]} · {LEVEL_NAMES[level]}</div>
        <h2 id="practice-end-h" tabIndex={-1} ref={heading}>{newBest ? "A new best!" : "Practice over"}</h2>
        <div className="practice-end__stars" aria-label={`${summary.stars} of 3 stars`}>{starText(summary.stars)}</div>
        <p><b>{summary.points} points</b>{pb && !newBest ? ` · your best here is ${pb.points}` : ""}</p>
        <dl>
          {summary.lines.map((l) => <div key={l.label} style={{ display: "contents" }}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}
        </dl>
        {bd && <p className="small muted">Clean tickets {bd.clean}: {bd.late} late, {bd.mod} wrong mod, {bd.drop} dropped, {bd.timing} off the timing.</p>}
        <p className="practice-end__try"><b>Try next time:</b> {summary.tip}</p>
        {opened !== undefined && <p className="callout callout--good"><b>{LEVEL_NAMES[opened]} is open now</b> — for practice and your real shifts.</p>}
        <p className="xs muted">Practice never touches the restaurant: no money, no stock, no reviews.</p>
        <div className="practice-end__row">
          <button className="btn btn--primary" onClick={() => onAgain(role, level)}>Again</button>
          {level < 2 && <button className="btn" onClick={() => onAgain(role, (level + 1) as ShiftLevel)}>Try {LEVEL_NAMES[level + 1]}</button>}
          <button className="btn btn--ghost" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
