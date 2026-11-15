import { useState } from "react";
import { Icon } from "../../components/Icon";
import type { Command, GameState, IngredientId } from "@full-plate/sim-core";
import { MoneyText } from "../../components/MoneyText";
import { Stepper } from "../../components/Stepper";
import { expectedCovers, restockLines, type StockNeed } from "./stockNeeds";
import { forecastLine, wholeHave } from "../../lib/dayLoop";
import { useSpendGuard } from "../../components/SpendGuard";
import { Term } from "../../components/Term";
import { content, EMERGENCY, emergencyLeft, emergencyPlan } from "../../sim";

interface Props {
  game: GameState; send: (cmd: Command) => void; needs: StockNeed[]; /** Day 0: opening stock arrives at "Open", so nothing reads as short. */ opening?: boolean;
  /** R15-A: offer the emergency van (planning, not in a daily challenge). */
  rush?: boolean;
}

function Shelf({ days, age }: { days: number; age: number }) {
  const left = Math.max(0, days - age);
  const shown = Math.min(days, 10);
  return (
    <span className="row" style={{ gap: 6 }} title={`Keeps ${days} day${days === 1 ? "" : "s"}; oldest batch is ${age} day${age === 1 ? "" : "s"} old`}>
      <span className="shelf" aria-hidden="true">
        {Array.from({ length: shown }, (_, i) => <i key={i} className={left <= 1 ? "shelf--short" : ""} style={{ opacity: i < Math.min(left, shown) ? 1 : 0.18 }} />)}
      </span>
      <span className="xs muted">{days}d{days > 10 ? "+" : ""}</span>
    </span>
  );
}

/** What filling tomorrow's shortfall costs (that much stock is never "extra"). */
function restockCost(game: GameState, rows: StockNeed[]): number {
  const unit = new Map(rows.map((r) => [r.ingredientId, r.unitCost]));
  return restockLines(game).reduce((a, [id, q]) => a + q * (unit.get(id) ?? 0), 0);
}

export function StockTab({ game, send, needs, opening = false, rush = false }: Props) {
  const [qty, setQty] = useState<Record<IngredientId, number>>({});
  const [everything, setEverything] = useState(false);
  const rows = [...needs].sort((a, b) => (b.need > 0 ? 1 : 0) - (a.need > 0 ? 1 : 0) || a.name.localeCompare(b.name));
  // Round 11 (D, U12): the order sheet lists what tonight's menu uses (and anything in the larder, coming, or in the
  // basket); "Show everything" opens the other ~90 ingredients. Day 1 was a 100-row table.
  const relevant = (r: StockNeed) => r.usedBy.length > 0 || r.onHand > 0 || r.incoming > 0 || (qty[r.ingredientId] ?? 0) > 0;
  const shown = everything ? rows : rows.filter(relevant);
  const hidden = rows.length - shown.length;
  const basket = rows.reduce((a, r) => a + (qty[r.ingredientId] ?? 0) * r.unitCost, 0);
  const ordered = game.orders.reduce((a, o) => a + o.cost, 0);
  const lines = new Map(rows.map((r) => [r.ingredientId, forecastLine(r, opening)]));
  const shortCount = [...lines.values()].filter((l) => l.tone === "short").length;
  const guests = expectedCovers(game);
  const fillShort = () => setQty({ ...qty, ...Object.fromEntries(restockLines(game)) });
  const { guard, dialog } = useSpendGuard(game);
  // Round 11 (U2): an order bigger than tomorrow's shortfall that would leave under three days of running costs asks first.
  const place = () => guard(basket > restockCost(game, rows) ? basket : 0, "This stock order", () => {
    for (const r of rows) {
      const q = qty[r.ingredientId] ?? 0;
      if (q > 0) send({ type: "ORDER_STOCK", ingredientId: r.ingredientId, qty: q });
    }
    setQty({});
  });

  return (
    <div className="stack">
      <div className="row">
        <h3 className="spacer">Larder & order sheet</h3>
      </div>
      {/* Round 7: the forecast in one line a child can read, before the table. */}
      <p className={`forecast forecast--${opening ? "opening" : shortCount ? "short" : "ok"}`} data-testid="stock-forecast">
        <span className="forecast__icon" aria-hidden="true"><Icon name={shortCount && !opening ? "stock" : "check"} size={24} /></span>
        <span>
          Next service: about <b>{guests}</b> guests.{" "}
          {opening ? "Today's opening stock is bought for you when you open." : shortCount ? <><b>{shortCount} thing{shortCount === 1 ? "" : "s"}</b> will run short — tap <b>{opening ? "Fill for tomorrow" : "Fill what's short"}</b>, then <b>Place order</b>.</> : "The larder covers it."}
        </span>
      </p>
      {opening && (
        <p className="callout" role="note"><b>First day:</b> today's opening stock is bought for you when you open. Anything you order here is for tomorrow.</p>
      )}
      <p className="callout">
        <b>Orders arrive tomorrow morning</b>, not today — today's service uses what's in the larder now.
        The easiest habit: restock from the evening screen after each service.
      </p>
      {rush && !opening && game.phase === "planning" && <RushPanel game={game} send={send} />}
      <table className="stocktable">
        <caption className="sr-only">The larder: what you have, what the next service needs, and your order</caption>
        <thead>
          <tr>
            <th scope="col">Ingredient</th>
            <th scope="col" className="r">On hand</th>
            <th scope="col" className="stocktable__wide">Keeps</th>
            <th scope="col">Next service</th>
            <th scope="col" className="r stocktable__wide">Unit cost</th>
            <th scope="col">Order</th>
            <th scope="col" className="r">Line cost</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const q = qty[r.ingredientId] ?? 0;
            const line = lines.get(r.ingredientId)!;
            return (
              <tr key={r.ingredientId}>
                <th scope="row">
                  <b>{r.name}</b>
                  {r.usedBy.length > 0 && <div className="xs faint">{r.usedBy.join(", ")}</div>}
                  <div className="xs muted stocktable__narrow"><MoneyText pence={r.unitCost} /> each · keeps {r.shelfLifeDays}d</div>
                </th>
                <td className="r num"><b>{wholeHave(r.onHand)}</b>{r.incoming > 0 && <div className="xs muted">+{wholeHave(r.incoming)} coming</div>}</td>
                <td className="stocktable__wide"><Shelf days={r.shelfLifeDays} age={r.age} /></td>
                <td>
                  <span className={`need need--${line.tone}`} data-testid={`forecast-${r.ingredientId}`}>
                    {line.tone === "short" ? <Icon name="warning" size={16} /> : line.tone === "ok" || line.tone === "coming" ? <Icon name="check" size={16} /> : null}{line.text}
                  </span>
                </td>
                <td className="r stocktable__wide"><MoneyText pence={r.unitCost} /></td>
                <td><Stepper label={`order of ${r.name}`} value={q} step={5} bigStep={20} max={500} onChange={(v) => setQty({ ...qty, [r.ingredientId]: v })} /></td>
                <td className="r">{q > 0 ? <MoneyText pence={q * r.unitCost} /> : <span className="faint">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(hidden > 0 || everything) && (
        <button className="btn btn--ghost stock__more" aria-expanded={everything} onClick={() => setEverything(!everything)}>
          <Icon name={everything ? "minus" : "plus"} size={18} />{everything ? "Show only what the menu uses" : `Show everything (${hidden} more)`}
        </button>
      )}
      <div className="row">
        <button className="btn btn--ghost" onClick={fillShort}>{opening ? "Fill for tomorrow" : "Fill what's short"}</button>
        {ordered > 0 && <span className="small muted">Already ordered today: <MoneyText pence={ordered} /></span>}
        <span className="spacer" />
        <span>Basket <b><MoneyText pence={basket} /></b></span>
        <button className="btn btn--green" disabled={basket === 0} onClick={place}>Place order</button>
      </div>
      <p className="xs faint">“Next service” is a rough guess: the busiest recent day, one main per guest plus some starters, sides, desserts and drinks. Prices shown are base prices; seasonal discounts apply at checkout. Fresh food spoils — don't over-order the short-life stuff.</p>
      {dialog}
    </div>
  );
}

/**
 * R15-A: "Need it tonight?" — sim-core's emergency plan (tonight's shortfall, scaled to the van's room) as one order
 * that arrives before opening, with the premium said out loud. Hidden when nothing is short for tonight.
 */
function RushPanel({ game, send }: { game: GameState; send: (cmd: Command) => void }) {
  const plan = emergencyPlan(content, game);
  const left = emergencyLeft(game);
  const { guard, dialog } = useSpendGuard(game);
  if (!plan.qty && left === EMERGENCY.maxPortions) return null;
  const names = plan.lines.map(([id, q]) => `${q} × ${content.ingredients.find((i) => i.id === id)?.name ?? id}`);
  return (
    <div className="callout callout--warn rush" data-testid="rush-panel">
      <b>Need it tonight?</b>{" "}
      {plan.qty ? (
        <>An <Term id="emergency" inline>emergency order</Term> arrives before you open: {names.slice(0, 4).join(", ")}{names.length > 4 ? ` and ${names.length - 4} more` : ""}.
          It costs <MoneyText pence={plan.premium} whole /> more than ordering ahead (+{Math.round(EMERGENCY.premium * 100)}%), and the van takes {EMERGENCY.maxPortions} portions a day{left < EMERGENCY.maxPortions ? ` (${left} left)` : ""}.
          <div className="row row--wrap" style={{ marginTop: 6 }}>
            <button className="btn btn--sm" data-testid="rush-order" onClick={() => guard(plan.cost, "This rush delivery", () => plan.lines.forEach(([ingredientId, qty]) => send({ type: "EMERGENCY_ORDER", ingredientId, qty })))}>
              Rush it in · <MoneyText pence={plan.cost} whole />
            </button>
          </div>
        </>
      ) : <>The van has been: {EMERGENCY.maxPortions - left} portions came in this morning{left ? `, and there's room for ${left} more` : ", and it's full for today"}.</>}
      {dialog}
    </div>
  );
}
