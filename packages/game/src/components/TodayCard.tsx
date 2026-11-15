/**
 * Round 14 (F): the morning's "Today" card — one small real decision when there is one (a regular's VIP order due
 * today, the rival's week on Monday and Sunday). Hidden when nothing is live. A lazy chunk (it needs the voices data);
 * the rows are lib/today.ts.
 *
 * Round 15 (A): the card is where she makes the day's call — today's special first (lib/special.ts ranks the dishes and
 * says why today, in one line; a tap puts it on the board, a second chip sets the board price), then F's rows. Not in a
 * daily challenge (the challenge scores the plain game) or a career (the card isn't shown there).
 */
import { useMemo, useState } from "react";
import type { Command, GameState } from "@full-plate/sim-core";
import type { PathMeta } from "../state/paths";
import { content } from "../sim";
import { todayRows, type TodayTab } from "../lib/today";
import { specialPicks, type SpecialPick } from "../lib/special";
import { regularsOf } from "../lib/regulars";
import { weekdayIndex } from "../lib/calendar";
import { formatPence } from "../lib/format";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Term } from "./Term";
import { regularFace } from "./RegularsBook";
import { rivalFace } from "./RivalCard";
import { voices } from "../lib/voiceKit";
// Round 15 review: D's "next up" row (pure; lives with the book's data, so it rides in this lazy chunk).
import { nextMilestoneHint } from "../lib/milestones";
import "./today.css";

/** Dishes shown as chips (the best few, plus today's special if it isn't one of them). */
const SHOWN = 3;

export function TodayCard({ game, meta, send, onTab }: { game: GameState; meta?: PathMeta | undefined; send: (cmd: Command) => void; onTab: (t: TodayTab) => void }) {
  // Fixed for the morning: keyed on the day, the menu and the larder (a tap that adds the dish updates its row).
  const rows = useMemo(() => todayRows(content, game, meta?.voices), [game.day, game.menu, game.stock, game.history.length, meta?.voices?.day, game.special]); // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<Record<string, string>>({});
  const showSpecial = !meta?.challenge && game.phase === "planning";
  const picks = useMemo(() => {
    if (!showSpecial) return [];
    const today = weekdayIndex(game.day);
    const vip = new Map<string, string>();
    for (const r of regularsOf(game, meta?.voices)) if (r.open && r.open.weekday === today && r.open.from <= game.day) vip.set(r.open.dishId, r.def.name.split(" ")[0]!);
    return specialPicks(content, game, vip);
  }, [showSpecial, game.day, game.menu, game.stock, game.history.length, game.eightySixed, meta?.voices?.day]); // eslint-disable-line react-hooks/exhaustive-deps
  // Round 15 review: D's nextMilestoneHint as one quiet row — only when it returns something (never on day 1, in a
  // career or in a daily challenge; it is checked there too). Keyed on the day, so it doesn't move during the morning.
  const hint = useMemo(() => (meta && meta.mode === "owner" && !meta.challenge && game.day >= 1 ? nextMilestoneHint(game, meta) : undefined),
    [game.day, meta?.milestones?.day, meta?.mode, meta?.challenge]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length && !picks.length && !hint) return null;
  const face = (kind: string, who: string) => {
    if (kind === "vip") { const def = voices.regulars.regulars.find((r) => r.id === who); return def ? <Avatar spec={regularFace(def)} size={40} /> : null; }
    return <Avatar spec={rivalFace(who, "rival")} size={40} />;
  };
  return (
    <section className="card today" aria-label="Today" data-testid="today-card">
      <div className="today__k"><Icon name="calendar" size={16} /> Today</div>
      {picks.length > 0 && <SpecialRow game={game} picks={picks} send={send} />}
      {rows.length > 0 && <ul className="today__list">
        {rows.map((r) => (
          <li key={`${r.kind}-${r.who}`} className="today__row" data-testid={`today-${r.kind}`}>
            {face(r.kind, r.who)}
            <div>
              <b>{r.kind === "vip" ? <><Term id="vip" inline>VIP</Term> · {r.title}</> : r.title}</b>
              <div className="small">{r.text}</div>
            </div>
            {done[r.who] ? <span className="today__done small"><Icon name="check" size={16} /> {done[r.who]}</span> : r.act && (
              <button className="btn btn--sm" onClick={() => {
                if (r.act!.commands) { r.act!.commands.forEach(send); setDone((d) => ({ ...d, [r.who]: "Done" })); }
                if (r.act!.tab) onTab(r.act!.tab);
              }}>{r.act.label}</button>
            )}
          </li>
        ))}
      </ul>}
      {hint && (
        <p className="today__hint small muted" data-testid="today-milestone">
          <Icon name="stars" size={16} /> <span><b>Next in the book: {hint.title}.</b> {hint.text}</span>
        </p>
      )}
    </section>
  );
}

/** Round 15 (A): today's special — up to three dish chips and "None", the why-today line, the board price. */
function SpecialRow({ game, picks, send }: { game: GameState; picks: readonly SpecialPick[]; send: (cmd: Command) => void }) {
  const sp = game.special?.day === game.day ? game.special : undefined;
  const current = sp ? picks.find((p) => p.dishId === sp.dishId) : undefined;
  const shown: SpecialPick[] = picks.slice(0, SHOWN);
  if (current && !shown.includes(current)) shown.push(current);
  const focus = current ?? picks[0]!;
  const pick = (p: SpecialPick) => send({ type: "SET_SPECIAL", dishId: p.dishId, markup: p.markupFree ? 10 : 0 });
  return (
    <div className="special" data-testid="today-special">
      <div className="special__head">
        <b>Today's <Term id="special" inline>special</Term></b>
        <span className="small muted">{current ? (current.streak > 1 ? `day ${current.streak} on the board` : "on the board") : "pick one, or none"}</span>
      </div>
      <div className="special__picks" role="radiogroup" aria-label="Today's special">
        {shown.map((p) => (
          <button
            key={p.dishId} type="button" role="radio" aria-checked={current === p}
            className={`special__pick ${current === p ? "is-on" : ""} ${p.tone === "warn" ? "special__pick--warn" : ""}`}
            onClick={() => (current === p ? undefined : pick(p))}
          >
            {current === p && <Icon name="check" size={16} />}{p.name}
          </button>
        ))}
        <button type="button" role="radio" aria-checked={!current} className={`special__pick ${!current ? "is-on" : ""}`} onClick={() => sp && send({ type: "SET_SPECIAL", dishId: null })}>
          None
        </button>
      </div>
      <p className={`small special__why ${focus.tone === "warn" ? "special__why--warn" : ""}`} data-testid="special-why">
        {current ? null : <b>Best bet: {focus.name}. </b>}{focus.why}
      </p>
      {current && current.markupFree && (
        <div className="special__price" role="radiogroup" aria-label="Price on the board">
          <button type="button" role="radio" aria-checked={sp!.markup === 0} className={`special__pick ${sp!.markup === 0 ? "is-on" : ""}`} onClick={() => sp!.markup !== 0 && send({ type: "SET_SPECIAL", dishId: current.dishId, markup: 0 })}>
            Menu price {formatPence(current.price)}
          </button>
          <button type="button" role="radio" aria-checked={sp!.markup === 10} className={`special__pick ${sp!.markup === 10 ? "is-on" : ""}`} onClick={() => sp!.markup !== 10 && send({ type: "SET_SPECIAL", dishId: current.dishId, markup: 10 })}>
            Board +10% · {formatPence(current.boardPrice)}
          </button>
        </div>
      )}
    </div>
  );
}
