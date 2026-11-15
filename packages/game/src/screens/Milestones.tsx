/**
 * Round 15 (D): the two small ways into the book of firsts — the Restaurant tab's entry (how many, what's closest, the
 * button) and the Evening's one line (what went in tonight, or what's closest), with the year's review card on the
 * last night of each year. A lazy chunk; the book itself (MilestonesBook) is another, opened on a tap.
 */
import { Suspense, useMemo, useState } from "react";
import type { DayResult, GameState } from "@full-plate/sim-core";
import type { PathMeta } from "../state/paths";
import { lazyRetry } from "../lib/lazyRetry";
import { bookOf, earnedOn, nextUp, progressText, yearEndingOn } from "../lib/milestones";
import { rewardOf } from "../lib/milestoneRewards";
import { Icon } from "../components/Icon";
import "./milestones.css";

const MilestonesBook = lazyRetry(() => import("./MilestonesBook").then((m) => ({ default: m.MilestonesBook })));
const YearReview = lazyRetry(() => import("./MilestonesBook").then((m) => ({ default: m.YearReview })));

/** The book is for her own restaurant: not a career's employer, not a daily challenge. */
export const bookOn = (meta: PathMeta): boolean => meta.mode === "owner" && !meta.challenge;

/** Restaurant tab: the book at a glance. */
export function MilestonesCard({ game, meta }: { game: GameState; meta: PathMeta }) {
  const [open, setOpen] = useState(false);
  const v = useMemo(() => ({ book: bookOf({ game, meta }), next: nextUp({ game, meta }, 1)[0] }), [game, meta]);
  if (!bookOn(meta)) return null;
  return (
    <section className="card panel mscard" aria-labelledby="mscard-t" data-testid="milestones-card">
      <span className="mscard__badge" aria-hidden="true"><Icon name="trophy" size={28} /></span>
      <div className="mscard__text">
        <h3 id="mscard-t" className="mscard__title">Book of firsts</h3>
        <p className="small">
          <b>{v.book.earned} of {v.book.total}</b> in the book.
          {v.next ? <> Closest: <b>{v.next.def.title}</b> ({progressText(v.next.progress)}).</> : v.book.earned === 0 ? " Open for a night and the first page fills itself." : ""}
        </p>
      </div>
      <button className="btn btn--tap mscard__btn" onClick={() => setOpen(true)}>Open the book</button>
      {open && <Suspense fallback={null}><MilestonesBook game={game} meta={meta} onClose={() => setOpen(false)} /></Suspense>}
    </section>
  );
}

/** The Evening's one slot: tonight's new pages, else what's closest; on a year's last night, its review. */
export function MilestonesEvening({ game, result, meta }: { game: GameState; result: DayResult; meta: PathMeta }) {
  const [open, setOpen] = useState<"book" | "year" | null>(null);
  const m = meta.milestones;
  const tonight = useMemo(() => (m && m.day >= result.day ? earnedOn(m, result.day) : []), [m, result.day]);
  const next = useMemo(() => (tonight.length ? undefined : nextUp({ game, meta }, 1)[0]), [tonight.length, game, meta]);
  if (!bookOn(meta) || !m) return null;
  const ending = yearEndingOn(result.day);
  const year = ending !== undefined && m.years?.some((y) => y.y === ending) ? ending : undefined;
  const gift = tonight.map((d) => rewardOf(d.id)).find((r) => r);
  return (
    <>
      {year !== undefined && (
        <section className="card msyear" aria-label={`Year ${year} in review`} data-testid="year-card">
          <span className="mscard__badge" aria-hidden="true"><Icon name="calendar" size={28} /></span>
          <div className="mscard__text">
            <h3 className="mscard__title">That was year {year}.</h3>
            <p className="small">A year of nights, on one page: the best, the busiest, the dish they came for and everything that went in the book.</p>
          </div>
          <button className="btn btn--green btn--tap" onClick={() => setOpen("year")}>Year {year} in review</button>
        </section>
      )}
      <div className={`msline ${tonight.length ? "msline--new" : ""}`} data-testid="milestones-evening">
        <Icon name="trophy" size={22} />
        <p className="small spacer">
          {tonight.length
            ? <>New in the Book of firsts: <b>{tonight.slice(0, 3).map((d) => d.title).join(", ")}</b>{tonight.length > 3 ? ` and ${tonight.length - 3} more` : ""}.{gift && <> Unlocked: {gift.label.toLowerCase()}.</>}</>
            : next ? <>Book of firsts: closest is <b>{next.def.title}</b>, {progressText(next.progress)}.</>
            : <>Book of firsts: {Object.keys(m.got).length} in the book.</>}
        </p>
        <button className="btn btn--sm btn--tap" onClick={() => setOpen("book")}>Open the book</button>
      </div>
      <Suspense fallback={null}>
        {open === "book" && <MilestonesBook game={game} meta={meta} onClose={() => setOpen(null)} />}
        {open === "year" && year !== undefined && <YearReview game={game} meta={meta} year={year} onClose={() => setOpen(null)} />}
      </Suspense>
    </>
  );
}
