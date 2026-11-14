/**
 * Round 15 (D): the book of firsts and records (a sheet from the Restaurant tab or the Evening) and the year in review.
 * Next up (at most three, with the real counts), the records, every milestone by group — earned ones with their day
 * and one line about it, the rest with what earns them, hidden ones as a hint until met — and the finished years.
 * Everything comes from lib/milestones.ts; nothing here changes the game. Its own lazy chunk.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { GameState } from "@full-plate/sim-core";
import type { MsRec, MsYear, PathMeta } from "../state/paths";
import {
  bookOf, earnedInYear, GROUPS, mostLoved, nextUp, progressText, RECORDS, regularRecord, YEAR_DAYS, type MsEntry, type MsGroup,
} from "../lib/milestones";
import { regularsOf } from "../lib/regulars";
import { dishName } from "../lib/content";
import { content } from "../sim";
import { dateLabel } from "../lib/calendar";
import { formatPounds } from "../lib/format";
import { Dialog } from "../components/Dialog";
import { Icon, type IconName } from "../components/Icon";
import { Term } from "../components/Term";
import "./milestones.css";

const GROUP_ICON: Record<MsGroup, IconName> = { kitchen: "chefHat", money: "money", people: "people", rep: "stars", style: "paint", paths: "target", hands: "knife", friends: "heart" };
const plain = (n: number) => Math.round(n).toLocaleString("en-GB");
const dayText = (d: number) => (d < 0 ? "Before the book began" : `Day ${d + 1} · ${dateLabel(d)}`);

/** Trade words in a milestone's line get their glossary tip. */
function Words({ text }: { text: string }) {
  const parts = text.split(/\b(VIP|popularity|prestige)\b/);
  return <>{parts.map((p, i) => (p === "VIP" ? <Term key={i} id="vip" inline>VIP</Term> : p === "popularity" ? <Term key={i} id="popularity" inline>popularity</Term> : p === "prestige" ? <Term key={i} id="prestige" inline>prestige</Term> : p))}</>;
}

function Entry({ e }: { e: MsEntry }) {
  const hide = e.def.hidden && !e.got;
  return (
    <li className={`msentry ${e.got ? "is-got" : ""} ${hide ? "is-hidden" : ""}`} data-testid={`ms-${e.def.id}`} data-got={e.got ? "1" : "0"}>
      <span className="msentry__mark" aria-hidden="true">{e.got ? <Icon name="check" size={20} /> : hide ? "?" : ""}</span>
      <div className="msentry__body">
        <div className="msentry__title">{hide ? "A page still sealed" : e.def.title}{e.got && e.reward && <span className="chip msentry__gift"><Icon name="paint" size={16} />{e.reward.label}</span>}</div>
        {e.got ? (
          <div className="small">
            <span className="muted">{dayText(e.got[0])}</span>{e.got[1] ? <> · {e.got[1]}</> : e.got[0] < 0 ? <> · <Words text={e.def.text} /></> : null}
          </div>
        ) : (
          <div className="small muted">{hide ? e.def.hint : <Words text={e.def.text} />}{!hide && e.reward && <> Unlocks: {e.reward.label.toLowerCase()}.</>}</div>
        )}
        {e.progress && <Meter p={e.progress} />}
      </div>
    </li>
  );
}

function Meter({ p }: { p: [number, number, string] }) {
  const share = Math.max(0, Math.min(1, p[0] / p[1]));
  return (
    <div className="msmeter">
      <div className="msmeter__bar" role="progressbar" aria-valuemin={0} aria-valuemax={p[1]} aria-valuenow={p[0]} aria-valuetext={progressText(p)}>
        <i style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      <span className="xs muted">{progressText(p)}</span>
    </div>
  );
}

function recordText(id: string, r: MsRec): ReactNode {
  switch (id) {
    case "best": return <>{formatPounds(r[1])} profit{r[2] !== undefined ? `, ${plain(r[2])} guests` : ""}</>;
    case "busy": return <>{plain(r[1])} guests</>;
    case "rated": return <>{(r[1] / 100).toFixed(1)}★ from {plain(r[2] ?? 0)} guests</>;
    case "clean": return <>{plain(r[1])} guests, nobody walked out</>;
    case "full": return <>{r[1]} night{r[1] === 1 ? "" : "s"} running, twice the seats in guests</>;
    case "prof": return <>{r[1]} profitable night{r[1] === 1 ? "" : "s"} in a row</>;
    case "shift": return <>{plain(r[1])} points{r[2] !== undefined ? `, ${"★".repeat(r[2])}${"☆".repeat(3 - r[2])}` : ""}</>;
    case "quick": return <>{r[1]} out of 100 on the speed score</>;
    default: return null;
  }
}

function Records({ game, meta }: { game: GameState; meta: PathMeta }) {
  const m = meta.milestones;
  const loved = mostLoved(m);
  const story = regularRecord({ game, meta });
  const rows = RECORDS.filter((r) => m?.rec[r.id]);
  if (!rows.length && !loved && !story) return <p className="small muted">No records yet. Every night you open sets some.</p>;
  return (
    <dl className="msrecords">
      {rows.map((r) => {
        const v = m!.rec[r.id]!;
        const streak = r.id === "full" || r.id === "prof";
        return (
          <div key={r.id} className="msrecord" data-testid={`rec-${r.id}`}>
            <dt>{r.title}</dt>
            <dd><b>{recordText(r.id, v)}</b><span className="xs muted">{streak ? `ending ${dayText(v[0])}` : dayText(v[0])}</span></dd>
          </div>
        );
      })}
      {loved && (
        <div className="msrecord" data-testid="rec-dish">
          <dt>Most-loved dish</dt>
          <dd><b>{loved.name}: {plain(loved.plates)} plates</b><span className="xs muted">since the book began</span></dd>
        </div>
      )}
      {story && (
        <div className="msrecord" data-testid="rec-regular">
          <dt>{story.finished ? "A regular's whole story" : "Your furthest regular"}</dt>
          <dd>
            <b>{story.name}, {story.job.toLowerCase()}: {story.chapters} of 4 chapters{story.finished ? ", the end" : ""}</b>
            <span className="xs muted">from day {story.joined + 1} to day {story.last + 1}; {story.good} order{story.good === 1 ? "" : "s"} met. It's all in the Regulars book.</span>
          </dd>
        </div>
      )}
    </dl>
  );
}

export function MilestonesBook({ game, meta, onClose }: { game: GameState; meta: PathMeta; onClose: () => void }) {
  const [year, setYear] = useState<number | null>(null);
  const book = useMemo(() => bookOf({ game, meta }), [game, meta]);
  const next = useMemo(() => nextUp({ game, meta }, 3), [game, meta]);
  if (year !== null) return <YearReview game={game} meta={meta} year={year} onClose={() => setYear(null)} back />;
  const years = meta.milestones?.years ?? [];
  const before = meta.milestones && meta.milestones.from > 0;
  return (
    <Dialog title="Book of firsts" kicker={game.restaurantName} stamp={<Icon name="trophy" size={28} />} onClose={onClose} wide className="msbook">
      <div className="msbook__body">
        <p className="msbook__count" tabIndex={-1} data-autofocus><b>{book.earned} of {book.total}</b> in the book.{" "}
          <span className="small muted">Some pages stay sealed until you get there. A few unlock a design for your brand or postcard — nothing that changes how the game plays.</span>
        </p>
        {before && <p className="small muted" data-testid="ms-before">This game is older than the book: what happened before day {meta.milestones!.from + 1} is marked "before the book began".</p>}
        {next.length > 0 && (
          <section aria-labelledby="ms-next">
            <h3 id="ms-next" className="msbook__h">Next up</h3>
            <ul className="msnext">
              {next.map((x) => (
                <li key={x.def.id} className="msnext__row" data-testid={`next-${x.def.id}`}>
                  <b>{x.def.title}</b> <span className="small muted"><Words text={x.def.text} /></span>
                  <Meter p={x.progress} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="ms-rec">
          <h3 id="ms-rec" className="msbook__h">Records</h3>
          <Records game={game} meta={meta} />
        </section>
        {years.length > 0 && (
          <section aria-labelledby="ms-years">
            <h3 id="ms-years" className="msbook__h">Years</h3>
            <div className="msyears">
              {years.map((y) => <button key={y.y} className="btn btn--tap" onClick={() => setYear(y.y)}><Icon name="calendar" size={20} />Year {y.y} in review</button>)}
            </div>
          </section>
        )}
        {GROUPS.map((g) => {
          const es = book.entries.filter((e) => e.def.group === g.id);
          if (!es.length) return null;
          return (
            <section key={g.id} aria-labelledby={`ms-g-${g.id}`}>
              <h3 id={`ms-g-${g.id}`} className="msbook__h"><Icon name={GROUP_ICON[g.id]} size={20} />{g.title} <span className="small muted">{es.filter((e) => e.got).length} of {es.length}</span></h3>
              <ul className="mslist">{es.map((e) => <Entry key={e.def.id} e={e} />)}</ul>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}

/** A finished year on one page, from the memo's numbers, the book and the regulars. */
export function YearReview({ game, meta, year, onClose, back }: { game: GameState; meta: PathMeta; year: number; onClose: () => void; back?: boolean }) {
  const y: MsYear | undefined = meta.milestones?.years?.find((x) => x.y === year);
  const lo = (year - 1) * YEAR_DAYS, hi = year * YEAR_DAYS - 1;
  const firsts = earnedInYear(meta.milestones, year);
  const joined = useMemo(() => regularsOf(game, meta.voices).filter((r) => r.joined !== undefined && r.joined >= lo && r.joined <= hi), [game, meta.voices, lo, hi]);
  const hired = game.staff.filter((s) => s.hiredDay >= lo && s.hiredDay <= hi);
  return (
    <Dialog title={`Year ${year} in review`} kicker={game.restaurantName} stamp={<Icon name="calendar" size={28} />} onClose={onClose} wide className="msbook msreview">
      {!y ? <p className="small">This year ended before the book began, so there's nothing to show.</p> : (
        <div className="msbook__body" data-testid="year-review">
          {y.from > lo && <p className="small muted">The game only remembers this year from day {y.from + 1}; the numbers start there.</p>}
          <div className="msstats">
            <div className="msstat"><span className="xs muted">Nights open</span><b>{plain(y.open)}</b></div>
            <div className="msstat"><span className="xs muted">Guests</span><b>{plain(y.covers)}</b></div>
            <div className="msstat"><span className="xs muted"><Term id="takings" inline>Takings</Term></span><b>{formatPounds(y.revenue)}</b></div>
            <div className="msstat"><span className="xs muted">{y.profit >= 0 ? "Profit" : "Loss"}</span><b className={y.profit >= 0 ? "msup" : "msdown"}>{formatPounds(Math.abs(y.profit))}</b></div>
            <div className="msstat"><span className="xs muted">Average night</span><b>{y.rating ? `${(y.rating / 100).toFixed(1)}★` : "—"}</b></div>
          </div>
          <dl className="msrecords">
            {y.best && <div className="msrecord"><dt>Best night</dt><dd><b>{formatPounds(y.best[1])} profit, {plain(y.best[2] ?? 0)} guests</b><span className="xs muted">{dayText(y.best[0])}</span></dd></div>}
            {y.busy && <div className="msrecord"><dt>Busiest night</dt><dd><b>{plain(y.busy[1])} guests</b><span className="xs muted">{dayText(y.busy[0])}</span></dd></div>}
            {y.dish && <div className="msrecord"><dt>The dish they came for</dt><dd><b>{dishName(content, y.dish[0])}: {plain(y.dish[1])} plates</b></dd></div>}
          </dl>
          <section aria-labelledby="msr-firsts">
            <h3 id="msr-firsts" className="msbook__h">In the book this year</h3>
            {firsts.length ? <ul className="mslist">{firsts.map((d) => <li key={d.id} className="msentry is-got"><span className="msentry__mark" aria-hidden="true"><Icon name="check" size={20} /></span><div className="msentry__body"><div className="msentry__title">{d.title}</div><div className="small muted">{dayText(meta.milestones!.got[d.id]![0])}</div></div></li>)}</ul>
              : <p className="small muted">Nothing new this year. The pages aren't going anywhere.</p>}
          </section>
          {(joined.length > 0 || hired.length > 0) && (
            <section aria-labelledby="msr-people">
              <h3 id="msr-people" className="msbook__h">New faces</h3>
              <p className="small">
                {joined.length > 0 && <>Regulars: {joined.map((r) => r.def.name).join(", ")}. </>}
                {hired.length > 0 && <>Still on the team from this year's hiring: {hired.map((s) => s.name).join(", ")}.</>}
              </p>
            </section>
          )}
        </div>
      )}
      <div className="msbook__buttons">
        <button className="btn btn--tap" data-autofocus onClick={onClose}>{back ? <><Icon name="back" size={20} />Back to the book</> : "Close"}</button>
      </div>
    </Dialog>
  );
}
