import type { DayResult, GameState, Review } from "@full-plate/sim-core";
import { lazyRetry } from "../lib/lazyRetry";
import type { Command } from "@full-plate/sim-core";
import { content, OWNER_FATIGUE_WARNING, spendCheck, TABLE_COST } from "../sim";
import { BankCard, bankDue, hirePromptText, loanDue, loanGone, StarterLoanTip } from "../components/Bank";
import { Suspense, useState } from "react";
// Round 12 (B): the postcard button and its sheet are their own chunk.
const PostcardButton = lazyRetry(() => import("../components/PostcardDialog").then((m) => ({ default: m.PostcardButton })));
// Round 12 (E): the blogger's review, the regulars tonight and tomorrow's gossip (lazy; components/EveningExtras.tsx).
const EveningExtras = lazyRetry(() => import("../components/EveningExtras").then((m) => ({ default: m.EveningExtras })));
// R15-D: the book of firsts' one line (and, on a year's last night, its review).
const MilestonesEvening = lazyRetry(() => import("./Milestones").then((m) => ({ default: m.MilestonesEvening })));
import { unlocked as rewardsUnlocked } from "../lib/milestoneRewards";
import { FatigueNote } from "../components/FatigueNote";
import { restockLines } from "./planning/stockNeeds";
import { dishDays, lastStaffedDay, WALKOUTS_FOR_TABLE_TIP, worstDish, zeroNightCause, ZERO_HEADLINE } from "../lib/evening";
import { unplateable } from "../lib/plateable";
import { incidentLines, INCIDENT_ICON } from "../lib/incidents";
import { decorLines } from "../lib/decor";
import { coveringPhrase } from "../lib/staff";
import type { PlanningTab } from "./Planning";
import { MoneyText } from "../components/MoneyText";
import { Stars } from "../components/Stars";
import { Bar } from "../components/Bar";
import { dishName } from "../lib/content";
import { pct, signed } from "../lib/format";
import { clockLabel, dateLabel, WEEKDAY_NAMES, weekdayIndex } from "../lib/calendar";
import { moodFace } from "../lib/staff";
import { Avatar } from "../components/Avatar";
import type { EmpireCommand } from "@full-plate/sim-empire";
import type { ShiftSummary } from "@full-plate/handson";
import { forkDayOf, forkMilestone, type PathMeta } from "../state/paths";
import { tillSweepable } from "../state/pathEngine";
import { compactMeals } from "../components/StatusBar";
import { inSeason } from "@full-plate/sim-stars";
import { Term } from "../components/Term";
import { TermText } from "../components/TermText";
import { AdviceCard } from "../components/AdviceCard";
import { DayRhythm } from "../components/DayRhythm";
import { lastNights, versusYesterday } from "../lib/dayLoop";
import { formatPence } from "../lib/format";
import { ArrowLabel, Icon } from "../components/Icon";
import { Panel } from "../components/Panel";
import { CountUp } from "../lib/motion";
import { withNewDishReview } from "@full-plate/content";
import { eveningReviewText } from "../lib/reviewLines";
import { oneThingTomorrow } from "../lib/tomorrow";
import { eveningAdvice } from "../sim";
import { specialNightLine } from "../lib/specialLine";

/** Round 12 (A): tonight beat every earlier night (at least two of them, and tonight made money). */
/** R15-B: the manager's calls in the evening list. */
const CALL_ICON: Record<string, string> = { comp: "🧾", push: "🔥", ease: "🌿", home: "🏠", callin: "📞" };

export function bestNightSoFar(history: readonly DayResult[], r: DayResult): boolean {
  const before = history.filter((n) => n.day !== r.day);
  return r.profit > 0 && before.length >= 2 && before.every((n) => r.profit > n.profit);
}

/**
 * Round 7 (B): tonight's money as one big friendly figure (count-up, ▲/▼, green/red), what that is against last
 * night, and the last seven nights as bars, so "a tough night" has a size. The sums stay one tap away.
 */
/**
 * Round 14 (F, U9): profit vs cash, in her numbers. Profit counts the stock cooked (and binned) tonight, whenever it
 * was paid for; cash moves when stock is paid for, which is when it is ordered (it arrives the next morning).
 */
export function profitVsCash(game: Pick<GameState, "orders" | "day">, r: DayResult): { used: number; bought: number } {
  return { used: r.foodCost + r.waste.prep + r.waste.spoil, bought: r.day === game.day ? game.orders.reduce((a, o) => a + o.cost, 0) : 0 };
}

export function TonightMoney({ game, r }: { game: GameState; r: DayResult }) {
  const [why, setWhy] = useState(false);
  const pc = profitVsCash(game, r);
  const up = r.profit >= 0;
  const vs = versusYesterday(game.history.at(-1)?.day === r.day ? game.history : [...game.history, r]);
  const nights = lastNights(game.history.at(-1)?.day === r.day ? game.history : [...game.history, r]);
  const peak = Math.max(1, ...nights.map((n) => Math.abs(n.profit)));
  const best = bestNightSoFar(game.history, r);
  return (
    <section className={`tonight tonight--${up ? "up" : "down"}`} aria-label="Tonight's money">
      <div className="tonight__main">
        <div className="tonight__k">{up ? "Tonight you made" : "Tonight you lost"}</div>
        <button
          type="button" className="tonight__v" data-testid="profit-why-btn" aria-expanded={why} aria-controls="profit-why"
          title="Why isn't this the same as my cash?"
          style={{ background: "none", border: 0, padding: 0, cursor: "pointer", minHeight: 44, textAlign: "inherit" }}
          onClick={() => setWhy((x) => !x)}
        >
          <span className="tonight__arrow" aria-hidden="true"><Icon name={up ? "trendUp" : "trendDown"} size={44} /></span>
          <MoneyText pence={Math.abs(r.profit)} whole countUp="mount" />
        </button>
        {why && (
          <p className="small" id="profit-why" role="note" data-testid="profit-why" style={{ margin: "2px 0 6px" }}>
            <b>Profit</b> counts the <MoneyText pence={pc.used} whole /> of stock you cooked or binned tonight, whenever you paid for it.
            <br /><b>Cash</b> moves when you pay: stock is paid for when you order it, and you've ordered <MoneyText pence={pc.bought} whole /> today (it arrives tomorrow).
          </p>
        )}
        {best && <div className="tonight__best" data-testid="best-night"><Icon name="trophy" size={18} />Best night so far</div>}
        {vs !== undefined && (
          <div className={`tonight__vs tonight__vs--${vs >= 0 ? "up" : "down"}`}>
            {vs === 0 ? "The same as last night" : `${formatPence(Math.abs(vs), { whole: true })} ${vs > 0 ? "better" : "worse"} than last night`}
          </div>
        )}
        <div className="tonight__facts">
          <span><b><CountUp value={r.covers} mode="mount" ms={600} /></b> <Term id="covers" inline>guests</Term></span>
          <span className={r.walkouts ? "tonight__bad" : ""}><b>{r.walkouts}</b> walked out</span>
          <span><b><CountUp value={Number(r.averageRating.toFixed(1))} mode="mount" ms={600} digits={1} /></b> <Stars rating={r.averageRating} size={15} /></span>
          <span>Cash in the bank <b><MoneyText pence={game.cash} whole tone /></b></span>
        </div>
      </div>
      {nights.length > 1 && (
        <div className="tonight__week" role="img" aria-label={`Last ${nights.length} nights: ${nights.map((n) => `${WEEKDAY_NAMES[weekdayIndex(n.day)]} ${n.profit < 0 ? "lost" : "made"} ${formatPence(Math.abs(n.profit), { whole: true })}`).join(", ")}`}>
          <div className="tonight__bars" aria-hidden="true">
            {nights.map((n) => (
              <div key={n.day} className={`tonight__col ${n.day === r.day ? "is-tonight" : ""}`}>
                <div className="tonight__half tonight__half--up">{n.profit > 0 && <i style={{ height: `${Math.max(6, (n.profit / peak) * 100)}%` }} />}</div>
                <div className="tonight__half tonight__half--down">{n.profit < 0 && <i style={{ height: `${Math.max(6, (-n.profit / peak) * 100)}%` }} />}</div>
                <span className="tonight__day">{n.day === r.day ? "Today" : WEEKDAY_NAMES[weekdayIndex(n.day)]!.slice(0, 3)}</span>
              </div>
            ))}
          </div>
          <div className="tonight__weeknote">Your last {nights.length} nights</div>
        </div>
      )}
    </section>
  );
}

interface Props {
  game: GameState;
  result: DayResult | null;
  /** END_DAY on a normal evening; opens the event modal when tomorrow has a card (phase "event"). */
  onNext: () => void;
  /** Go to tomorrow's planning on a given tab (Hire → Staff, Buy a table → Restaurant). */
  onGoTo?: (tab: PlanningTab) => void;
  /** [round 6] The tip's one-tap action: end the evening, apply `commands` tomorrow morning, open `tab`. */
  onAct?: (commands: Command[], tab: PlanningTab, done: string, now?: boolean) => void;
  nextLabel: string;
  send: (cmd: Command) => void;
  /** Round 3: path layers (Empire sweep, Stars news) and the hands-on score. */
  meta?: PathMeta;
  sendEmpire?: (cmd: EmpireCommand) => void;
  shiftSummary?: ShiftSummary | null;
}

const STARS_LINE: Partial<Record<string, string>> = { CRITIC_REVIEW: "🎩", INSPECTOR_HINT: "🕵️", STRESS_WARNING: "😰", BURNOUT: "🔥", RESEARCH_DONE: "🧪", SMYTH_ARC_STARTED: "🧑‍🍳", HEAD_CHEF_LEFT: "👋", STAGIAIRE_SCANDAL: "📰", FIFTY_BEST: "🌍", GAULT_MILLAU: "🎩", GOOD_FOOD: "📗", INSPECTION_SEASON: "🗓️", SHORT_MENU: "📉" };

/** Round 3 cards: the Empire's evening (meals, HQ, move cash), the Stars' news, and the hands-on score. */
function PathCards({ game, meta, sendEmpire, shiftSummary }: { game: GameState; meta?: PathMeta; sendEmpire?: (cmd: EmpireCommand) => void; shiftSummary?: ShiftSummary | null }) {
  const e = meta?.empire;
  const news = (meta?.starsEvents ?? []).flatMap((ev) => {
    const icon = STARS_LINE[ev.type];
    if (!icon) return [];
    const text = ev.type === "CRITIC_REVIEW" ? `${ev.review.critic} (${"★".repeat(ev.review.rating)}): “${ev.review.text}”`
      : ev.type === "INSPECTOR_HINT" ? ev.text
      : ev.type === "STRESS_WARNING" ? `Your head chef's stress is at ${Math.round(ev.stress)}.`
      : ev.type === "BURNOUT" ? "Your head chef has burnt out. The kitchen will wobble for a while."
      : ev.type === "RESEARCH_DONE" ? `The test kitchen finished ${dishName(content, ev.dishId)}: it's a signature now.`
      : ev.type === "SMYTH_ARC_STARTED" ? "Your head chef wants a place of their own — see the Stars tab."
      : ev.type === "HEAD_CHEF_LEFT" ? (ev.backed ? "Your head chef has left to open their own place, with your blessing." : `Your head chef has left${ev.rival ? ` to open ${ev.rival}` : ""}.`)
      : ev.type === "STAGIAIRE_SCANDAL" ? "A newspaper story about unpaid stagiaires. Ouch."
      : ev.type === "FIFTY_BEST" ? (ev.hallOfFame ? "The World's 50 Greatest Tables: number one — into the hall of fame!" : ev.rank ? `The World's 50 Greatest Tables: number ${ev.rank}.` : "Not on the World's 50 Greatest Tables list this year.")
      : ev.type === "GAULT_MILLAU" ? `The Toque Guide gives you ${ev.points.toFixed(1)}/20.`
      : ev.type === "GOOD_FOOD" ? (ev.tier ? `The Good Table Guide lists you at ${ev.tier}/10.` : "Not in the Good Table Guide this year.")
      : ev.type === "INSPECTION_SEASON" ? `Inspection season: ${ev.daysToGuide} days to guide day.`
      : ev.type === "SHORT_MENU" ? ev.text : "";
    return text ? [{ icon, text }] : [];
  });
  const lastMeals = e?.history.at(-1);
  // Round 11: the sweep leaves a week's rent and wages in the till; HQ's top-up tonight (if any) is said out loud.
  const spare = e ? tillSweepable(game) : 0;
  const topUp = e ? meta?.empireEvents.filter((x) => x.kind === "topUp" && x.day === e.hq.day && x.text.startsWith("HQ topped up")).at(-1) : undefined;
  // Year 2 has started but nobody has come calling yet: say what's missing (once a week, on Sundays).
  const fork = meta?.fork;
  const forkHint = meta && meta.mode === "owner" && fork && !fork.chosen && !fork.offered && game.day >= forkDayOf(meta) && weekdayIndex(game.day) === 6 ? forkMilestone(game, forkDayOf(meta)).missing : undefined;
  return (
    <>
      {forkHint && (
        <div className="card tip">
          <span className="tip__icon" aria-hidden="true">🍴</span>
          <div className="spacer"><b>People in the trade are watching.</b> <span className="small">A franchise consultant and a critic both want to visit when you {forkHint}.</span></div>
        </div>
      )}
      {shiftSummary && (
        <div className="card tip">
          <span className="tip__icon" aria-hidden="true">🧑‍🍳</span>
          <div className="spacer">
            <b>You jumped in: {"★".repeat(shiftSummary.stars)}{"☆".repeat(3 - shiftSummary.stars)} · {shiftSummary.points} points</b>
            <div className="small">{shiftSummary.lines.map((l) => `${l.label} ${l.value}`).join(" · ")}</div>
          </div>
        </div>
      )}
      {e && (
        <div className="card">
          <div className="card__title"><h3>🍔 {e.brand.name} tonight</h3><span className="xs faint">{e.sites.filter((x) => x.status === "open").length} site{e.sites.filter((x) => x.status === "open").length === 1 ? "" : "s"}</span></div>
          <div className="small">Meals served so far: <b>{compactMeals(e.mealsServedTotal)}</b> · <Term id="hqCash" inline>HQ cash</Term> <MoneyText pence={e.hq.cash} whole tone /> · <Term id="hq" inline>HQ</Term> net today <MoneyText pence={e.hq.lastDayNet} whole tone signed /></div>
          {lastMeals && <div className="xs muted">This month so far: {lastMeals.sites} sites trading.</div>}
          {topUp && <div className="small" role="note">🏦 <TermText text={topUp.text} /> The shop ran short tonight, so <Term id="hq" inline>HQ</Term> paid its bills.</div>}
          {sendEmpire && spare >= 10_000 && (
            <button className="btn btn--sm btn--green" style={{ marginTop: 8 }} onClick={() => sendEmpire({ type: "TRANSFER_FROM_FOCUSED", amount: spare })}>Sweep <MoneyText pence={spare} whole /> from the till to <Term id="hq" inline inButton>HQ</Term></button>
          )}
        </div>
      )}
      {news.length > 0 && (
        <div className="card">
          <div className="card__title"><h3>⭐ News from the guides</h3></div>
          <ul className="happened">{news.map((n, i) => <li key={i} className="happened__row"><span aria-hidden="true">{n.icon}</span><div className="small"><TermText text={n.text} /></div></li>)}</ul>
        </div>
      )}
    </>
  );
}

/** Orders tomorrow's shortfall now (ORDER_STOCK is allowed in the evening; deliveries land next morning). */
function Restock({ game, send, inspection = false, stars = 0 }: { game: GameState; send: (cmd: Command) => void; inspection?: boolean; stars?: number }) {
  const lines = restockLines(game);
  const unit = (id: string) => content.ingredients.find((i) => i.id === id)?.unitCost ?? 0;
  const cost = lines.reduce((a, [id, q]) => a + q * unit(id), 0);
  const ordered = game.orders.length > 0;
  return (
    <div className={`card restock ${inspection && lines.length > 0 ? "callout--warn" : ""}`}>
      <div className="spacer">
        <h3>Stock for tomorrow</h3>
        {inspection && lines.length > 0 && <div className="small"><b>🕵️ Inspectors are about.</b> Run out tomorrow and a short menu could cost you {stars > 0 ? "the star" : "a star"}.</div>}
        <div className="small muted">
          {lines.length === 0
            ? ordered ? "Order placed — it arrives in the morning." : "The larder looks fine for tomorrow."
            : <>{lines.length} ingredient{lines.length > 1 ? "s" : ""} will run short. Deliveries arrive tomorrow morning.</>}
        </div>
      </div>
      {lines.length > 0 && (
        <button className="btn btn--green" onClick={() => lines.forEach(([ingredientId, qty]) => send({ type: "ORDER_STOCK", ingredientId, qty }))}>
          Restock for tomorrow · ≈<MoneyText pence={cost} whole />
        </button>
      )}
    </div>
  );
}

const SOURCE: Record<Review["source"], { icon: string; label: string }> = {
  walkin: { icon: "🚶", label: "Walk-in" },
  online: { icon: "💻", label: "Online" },
  critic: { icon: "🎩", label: "Critic" },
  wordofmouth: { icon: "💬", label: "Word of mouth" },
};

export function Delta({ v, digits = 1, suffix = "" }: { v: number; digits?: number; suffix?: string }) {
  const r = Number(v.toFixed(digits));
  const dir = r > 0 ? "up" : r < 0 ? "down" : "flat";
  return (
    <span className={`delta delta--${dir}`} aria-label={`${dir === "up" ? "up" : dir === "down" ? "down" : "no change"} ${Math.abs(r)}`}>
      {dir === "up" ? "▲" : dir === "down" ? "▼" : "•"} {signed(r, digits)}{suffix}
    </span>
  );
}

function Worst({ game, r }: { game: GameState; r: DayResult }) {
  // In the evening the state still holds today's service tally (per-dish sold + quality).
  const w = r.day === game.day ? worstDish(dishDays(content, game), r.worstDish) : null;
  return (
    <div className="dishpick dishpick--worst">
      <span className="dishpick__icon" aria-hidden="true"><Icon name="trendDown" size={26} /></span>
      <div>
        <div className="dishpick__k">{w?.reason === "unpopular" ? "Least popular" : w ? "Lowest quality" : "Worst dish"}</div>
        <div className="dishpick__name">{w ? dishName(content, w.dishId) : "—"}</div>
        <div className="xs muted">{w ? w.text : "Nothing stood out (dishes that sold fewer than 3 plates don't count)."}</div>
      </div>
    </div>
  );
}

/** Round 14 (F): "one thing to change tomorrow" (lib/tomorrow.ts), in the tip's place when the sim has no tip. */
function OneThingCard({ t, onAct, onGoTo }: { t: NonNullable<ReturnType<typeof oneThingTomorrow>>; onAct?: Props["onAct"]; onGoTo?: Props["onGoTo"] }) {
  return (
    <section className="card tip advice" aria-label="One thing for tomorrow" data-testid="one-thing" data-kind={t.kind}>
      <span className="tip__icon" aria-hidden="true">{t.kind === "ranOut" ? "📦" : t.kind === "waits" ? "⏳" : "💷"}</span>
      <div className="spacer advice__text">
        <div className="advice__k">One thing for tomorrow</div>
        <b className="advice__title"><TermText text={t.title} /></b>
        <div className="advice__body small">{t.text}</div>
      </div>
      {t.act && (t.act.commands && onAct
        ? <button className="btn btn--sm btn--green" onClick={() => onAct(t.act!.commands!, t.act!.tab, t.act!.done ?? "Done.")}>{t.act.label}</button>
        : onGoTo && <button className="btn btn--sm" onClick={() => onGoTo(t.act!.tab)}>{t.act.label}</button>)}
    </section>
  );
}

/** "Friday, Saturday and Sunday" */
export function dayList(days: readonly number[]): string {
  const n = days.map((d) => WEEKDAY_NAMES[d]!);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
}

export function Evening({ game, result, onNext, onGoTo, onAct, nextLabel, send, meta, sendEmpire, shiftSummary }: Props) {
  if (!result) {
    return (
      <div className="page">
        <div className="empty">No results for today. <button className="btn btn--sm" onClick={onNext}>{nextLabel}</button></div>
      </div>
    );
  }
  const r = result;
  const reviews = withNewDishReview(r.reviews, meta, game.seed, game.restaurantName, r); // R12-F: an invented dish's first night
  // Round 14 (F, U10): no line twice in one evening, and the dish named as it is now (display only; the save keeps the sim's words).
  const reviewWords = eveningReviewText(reviews, { pools: content.reviewTemplates ?? {}, restaurant: game.restaurantName, dishName: (id) => content.dishes.find((d) => d.id === id)?.name });
  const sameAgain = reviewWords.filter((x) => x === null).length;
  // profit = revenue − vat − food − prep waste − spoilage − labour − rent − overheads − incident costs − loan (sim-core stats.ts).
  // Plate waste is already inside food cost, so it is shown as a note, not a line.
  const vat = r.vat ?? 0;
  const overheads = r.overheads ?? 0;
  const incidentCosts = r.incidentCosts ?? 0;
  const wasteCost = r.waste.prep + r.waste.spoil;
  const ofRev = (v: number) => (r.revenue > 0 ? pct(v / r.revenue) : "—");
  const good = r.profit >= 0;
  const moods = Object.entries(r.staffMoodDelta);
  const levelUps = game.log.filter((l) => l.day === r.day && l.text.startsWith("Level up!")).map((l) => l.text);
  const happened = incidentLines(r, game);
  const decorNight = decorLines(r, game); // round 10: new decor's first night, the fitters, tired items
  const calls = r.calls ?? []; // R15-B: one line per manager's call and what it did
  const covered = r.ownerCovered ?? [];
  const staffed = covered.length ? lastStaffedDay(game.history, r.day) : undefined;
  const moreTables = r.walkouts > WALKOUTS_FOR_TABLE_TIP && game.tables.length < content.balance.maxTables;
  // Round 11 (U6): advice she can't afford is greyed, not pushed (a table that leaves under three days' running costs).
  const tableOk = !spendCheck(content, game, TABLE_COST).risky;
  const hire = hirePromptText(game);
  const over = game.phase === "gameover";
  // Round 14 (F): when the sim has no tip tonight, one thing to change tomorrow from tonight's own numbers.
  const tip = over || meta?.mode === "career" ? null : eveningAdvice(game, content);
  const oneThing = tip || over ? undefined : oneThingTomorrow(game, r, (id) => dishName(content, id), (id) => content.dishes.find((d) => d.id === id)?.suggestedPrice, (id) => content.dishes.find((d) => d.id === id)?.course);
  // Round 14 (F, U5): a night nobody ate says why in the headline (closed, empty larder, nobody on).
  const zero = zeroNightCause(r, game, r.day === game.day ? unplateable(content, game).length : 0, weekdayIndex(r.day));

  return (
    <div className="page">
      <div className="evening">
        <div className="evening__head beathead">
          <DayRhythm beat="evening" weekday={WEEKDAY_NAMES[weekdayIndex(r.day)]!} />
          <h1 title={`Day ${r.day + 1} · ${dateLabel(r.day)}`}>{zero ? ZERO_HEADLINE[zero].title : good ? (r.averageRating >= 4 ? "What a night!" : "Doors closed, money in the till.") : "A tough night."}</h1>
          {/* R12-B */}<Suspense fallback={null}><PostcardButton game={game} result={r} gold={rewardsUnlocked(meta?.milestones, "frame").length > 0} /></Suspense>
        </div>
        {zero && <p className="callout callout--warn" style={{ gridColumn: "1 / -1", margin: 0 }} role="note" data-testid="zero-night">{ZERO_HEADLINE[zero].line}</p>}
        {/* Round 6: tonight's one tip comes first, across both columns (round 5's rota tip is one of them). */}
        {game.phase !== "gameover" && meta?.mode !== "career" && <div className="evening__tip">{tip ? <AdviceCard game={game} advice={tip} onAct={onAct} /> : oneThing && <OneThingCard t={oneThing} onAct={onAct} onGoTo={onGoTo} />}</div>}
        <div className="evening__money"><TonightMoney game={game} r={r} /></div>
        {/* Round 11 (U3/G2): the bank's countdown and the staffless way out, before anything else she might read. */}
        {!over && meta?.mode !== "career" && (bankDue(game) || loanDue(game) || loanGone(game)) && (
          <div className="evening__bank">
            <Suspense fallback={null}>
              {bankDue(game) ? <BankCard game={game} send={send} onGoTo={onGoTo} onAct={onAct} /> : <StarterLoanTip game={game} send={send} />}
            </Suspense>
          </div>
        )}

        <div className="stack">
          {game.phase !== "gameover" && <Restock game={game} send={send} inspection={!!meta?.stars && !meta.stars.ending && inSeason(meta.stars, game.day + 1)} stars={meta?.stars?.guides.michelin.stars ?? 0} />}
          {/* R15-D */}{meta && <Suspense fallback={null}><MilestonesEvening game={game} result={r} meta={meta} /></Suspense>}
          <PathCards game={game} {...(meta ? { meta } : {})} {...(sendEmpire ? { sendEmpire } : {})} shiftSummary={shiftSummary ?? null} />
          {covered.length > 0 && (
            <div className="card tip tip--amber">
              <span className="tip__icon" aria-hidden="true">🧑‍🍳</span>
              <div className="spacer">
                <b>You covered {coveringPhrase(covered)} yourself today.</b>
                <div className="small">
                  {staffed
                    ? <>Day {staffed.day + 1}, with a full team: {staffed.covers} served, {staffed.walkouts} walked out, {staffed.averageRating.toFixed(1)}★. Today: {r.covers} served, {r.walkouts} walked out, {r.averageRating.toFixed(1)}★.</>
                    : <>Today: {r.covers} served, {r.walkouts} walked out, {r.averageRating.toFixed(1)}★. A proper team cooks better and faster, and you'll get tired doing it all.</>}
                </div>
              </div>
              {onGoTo && <button className="btn btn--sm" onClick={() => onGoTo("staff")}>{hire.text}</button>}
            </div>
          )}
          {(game.ownerFatigue ?? 0) >= OWNER_FATIGUE_WARNING && game.phase !== "gameover" && <FatigueNote fatigue={game.ownerFatigue ?? 0} onHire={onGoTo ? () => onGoTo("staff") : undefined} hireLabel={hire.text} />}
          {moreTables && (
            <div className={`card tip ${tableOk ? "" : "tip--off"}`} data-testid="table-tip">
              <span className="tip__icon" aria-hidden="true">🪑</span>
              <div className="spacer">
                <b>{r.walkouts} people walked out.</b>
                <div className="small">
                  Another table (<MoneyText pence={TABLE_COST} whole />) seats more of the queue — if the kitchen can keep up.
                  {!tableOk && " Not now, though: keep your money for the bills until you're doing better."}
                </div>
              </div>
              {tableOk ? onGoTo && <button className="btn btn--sm" onClick={() => onGoTo("restaurant")}>Buy a table →</button> : <span className="tip__cant">Can't afford</span>}
            </div>
          )}
          <details className="card sums">
            <summary className="sums__summary"><h3>Where the money went</h3><span className="small muted">tap to see the sums</span></summary>
            <table className="pnl">
              <caption className="sr-only">Where tonight's money went: sales, then each cost, then {good ? "profit" : "loss"}</caption>
              <tbody>
                <tr><td>Food & drink sales</td><td><MoneyText pence={r.revenue} /></td></tr>
                <tr className="pnl__cost"><td><Term id="vat" inline>VAT</Term> to the taxman <span className="pnl__pct">{ofRev(vat)}</span></td><td><MoneyText pence={-vat} /></td></tr>
                <tr className="pnl__cost"><td>Food cost <span className="pnl__pct">{ofRev(r.foodCost)}</span></td><td><MoneyText pence={-r.foodCost} /></td></tr>
                <tr className="pnl__cost"><td>Staff wages <span className="pnl__pct">{ofRev(r.labourCost)}</span></td><td><MoneyText pence={-r.labourCost} /></td></tr>
                <tr className="pnl__cost"><td>Rent (today's share)</td><td><MoneyText pence={-r.rent} /></td></tr>
                <tr className="pnl__cost"><td>Bills &amp; card fees</td><td><MoneyText pence={-overheads} /></td></tr>
                {incidentCosts > 0 && <tr className="pnl__cost"><td>Problems sorted <span className="pnl__pct">call-ins, engineer, treats</span></td><td><MoneyText pence={-incidentCosts} /></td></tr>}
                <tr className="pnl__cost"><td>Loan repayment</td><td><MoneyText pence={-r.loanPayment} /></td></tr>
                <tr className="pnl__cost"><td>Waste <span className="pnl__pct">{ofRev(wasteCost)}</span></td><td><MoneyText pence={-wasteCost} /></td></tr>
                <tr className="pnl__sub"><td>Prep trimmings</td><td><MoneyText pence={-r.waste.prep} /></td></tr>
                <tr className="pnl__sub"><td>Spoiled stock</td><td><MoneyText pence={-r.waste.spoil} /></td></tr>
                <tr className="pnl__total"><th scope="row">{good ? "Profit" : "Loss"}</th><td><MoneyText pence={r.profit} tone signed /></td></tr>
              </tbody>
            </table>
            <p className="xs faint" style={{ marginTop: 8 }}>
              Left on plates: <MoneyText pence={r.waste.plate} /> (already in food cost) · Tips for the team: <MoneyText pence={r.tips} /> (not your money) · Cash now: <MoneyText pence={game.cash} tone />
              {/* R15-A */}{r.emergency && <> · This morning's rush delivery: <MoneyText pence={r.emergency.cost} /> for {r.emergency.qty} portions, <MoneyText pence={r.emergency.premium} /> of it the premium</>}
            </p>
          </details>

          <Panel title="Reputation" sub="how the town sees you">
            <div className="repgrid">
              <div className="reprow"><Term id="popularity">Popularity</Term><Bar value={game.reputation.popularity} tone="accent" /><Delta v={r.popularityDelta} /></div>
              <div className="reprow"><Term id="prestige">Prestige</Term><Bar value={game.reputation.prestige} tone="plum" /><Delta v={r.prestigeDelta} /></div>
            </div>
          </Panel>
        </div>

        <div className="stack">
          <div className="dishpair">
            <div className="dishpick dishpick--best">
              <span className="dishpick__icon" aria-hidden="true"><Icon name="trophy" size={26} /></span>
              <div><div className="dishpick__k">Best dish</div><div className="dishpick__name">{r.bestDish ? dishName(content, r.bestDish) : "—"}</div></div>
            </div>
            <Worst game={game} r={r} />
          </div>
          {/* R15-A: what the day's special did, in one honest line */}
          {r.special && <p className="card special-night small" data-testid="special-night"><Icon name="stars" size={18} /> {specialNightLine(r, (id) => dishName(content, id))}</p>}

          {happened.length + decorNight.length + calls.length > 0 && (
            <Panel title="What happened today" sub={`${happened.length + decorNight.length + calls.length} thing${happened.length + decorNight.length + calls.length === 1 ? "" : "s"}`}>
              <ul className="happened">
                {decorNight.map((d, i) => (
                  <li key={`decor${i}`} className={`happened__row ${d.bad ? "happened__row--bad" : ""}`}>
                    <span aria-hidden="true">{d.icon}</span>
                    <div>
                      <div><b>{d.title}</b></div>
                      <div className="small"><TermText text={d.text} /></div>
                    </div>
                  </li>
                ))}
                {/* R15-B: the manager's calls, in the order she made them */}
                {calls.map((c, i) => (
                  <li key={`call${i}`} className="happened__row" data-call-line={c.kind}>
                    <span aria-hidden="true">{CALL_ICON[c.kind]}</span>
                    <div>
                      <div><b>{c.text}</b> <span className="xs muted">· {clockLabel(c.tick)}</span></div>
                      {c.outcome && <div className="small"><TermText text={c.outcome} /></div>}
                    </div>
                  </li>
                ))}
                {happened.map((h, i) => (
                  <li key={i} className={`happened__row ${h.ignored ? "happened__row--bad" : ""}`}>
                    <span aria-hidden="true">{INCIDENT_ICON[h.kind] ?? "❗"}</span>
                    <div>
                      <div><b>{h.title}</b> <span className="xs muted">· {h.choice}</span></div>
                      {h.outcome && <div className="small"><TermText text={h.outcome} /></div>}
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="What people said" sub={`${reviews.length} review${reviews.length === 1 ? "" : "s"}`}>
            {reviews.length === 0 ? <div className="empty small">Nobody wrote anything today.</div> : (
              <div className="reviews">
                {reviews.map((rv, i) => reviewWords[i] === null ? null : (
                  <div key={i} className="review">
                    <span className="review__icon" title={SOURCE[rv.source].label} aria-hidden="true">{SOURCE[rv.source].icon}</span>
                    <div>
                      <div className="row"><Stars rating={rv.rating} size={14} /><span className="review__src">{SOURCE[rv.source].label}{rv.dishId ? ` · ${dishName(content, rv.dishId)}${rv.dishId === r.special?.dishId ? " (today's special)" : ""}` : ""}</span></div>
                      <div className="review__text">“<TermText text={reviewWords[i] ?? rv.text} />”</div>
                    </div>
                  </div>
                ))}
                {sameAgain > 0 && <p className="small muted" data-testid="reviews-same">{sameAgain} more {sameAgain === 1 ? "guest" : "guests"} said much the same.</p>}
              </div>
            )}
          </Panel>

          {meta?.mode !== "career" && <Suspense fallback={null}><EveningExtras game={game} result={r} meta={meta} /></Suspense>}

          <Panel title="How the team feels">
            {/* Round 10: a level-up line for anyone who finished a training level today (sim-core logs "Level up! …"). */}
            {levelUps.map((l) => (
              <p key={l} className="levelup" data-testid="level-up"><Icon name="graduation" size={20} /><span>{l}</span></p>
            ))}
            {moods.length === 0 ? <div className="empty small">No mood changes today.</div> : (
              <div className="moodlist">
                {moods.map(([id, d]) => {
                  const s = game.staff.find((x) => x.id === id);
                  return (
                    <div key={id} className="moodrow">
                      {s ? <Avatar person={s} size={32} mood={s.mood} /> : <span />}
                      <span>
                        <b>{s?.name ?? "Former staff"}</b> <span aria-hidden="true">{s ? moodFace(s.mood) : ""}</span>
                        {/* Round 11 (U12): the reason only when it points the same way as tonight's change. */}
                        {s?.moodWhy && Math.abs(d) >= 0.5 && Math.sign(s.moodWhy.delta) === Math.sign(d) && <span className="moodrow__why xs muted" data-testid="mood-why">{s.moodWhy.text}</span>}
                      </span>
                      {s ? <Bar value={s.mood} tone="auto" size="sm" /> : <span />}
                      <Delta v={d} digits={0} />
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>
      {/* Round 7: the same bottom-right place as Planning's "Open for service". */}
      <div className="actiondock actiondock--page">
        <span className="actiondock__note small muted">Average spend <b><MoneyText pence={r.averageSpend} /></b> a guest</span>
        <button className="btn btn--primary btn--xl" onClick={onNext} autoFocus><ArrowLabel text={nextLabel} /></button>
      </div>
    </div>
  );
}
