/**
 * Round 15 (B): the manager's calls during service (sim-core calls.ts, MANAGER_CALL) — the panel and the one prompt.
 *
 * - `CallsPanel`: every call that makes sense now, with its cause on the floor, what it costs (before she taps) and why
 *   it is waiting (cooldown, too late). On an upright phone it is the first card in the service sheet's body (half);
 *   on a tablet or desktop it sits in the side column beside the floor.
 * - `callPrompt`: at most one call is suggested at a time, only at 1× and 2× (never at 4×: the panel still has them),
 *   never while a problem card is waiting, and never paused for. "Not now" hides that one for the rest of the night.
 * - `callMarks`: the floor's markers (a "waited N min" pill over each table a comp is offered for, "N on the rail" at
 *   the pass for a push, "pushed / easing off" while one runs).
 *
 * Lives in the Service chunk (lazy). UI memory only: the sim decides what is available.
 */
import { useState } from "react";
import type { CallOffer, Command, GameState } from "@full-plate/sim-core";
import { callOffers, callsOf, content, topCall } from "../sim";
import { clockLabel } from "../lib/calendar";
import { Term } from "../components/Term";
import { Icon } from "../components/Icon";
import { formatPence } from "../lib/format";
import "./calls.css";

const money = (p: number) => formatPence(Math.abs(p), { trim: true });

/** The command a call offer makes. */
export function callCommand(o: CallOffer): Command {
  if (o.kind === "comp") return { type: "MANAGER_CALL", call: "comp", customerId: o.ref! };
  if (o.kind === "home" || o.kind === "callin") return { type: "MANAGER_CALL", call: o.kind, staffId: o.ref! };
  return { type: "MANAGER_CALL", call: o.kind };
}

/** A stable key for "Not now" and focusing a row. */
export const callKey = (o: Pick<CallOffer, "kind" | "ref">): string => `${o.kind}:${o.ref ?? ""}`;

/** The button's words: what it does and what it costs. */
export function callButton(o: CallOffer): string {
  switch (o.kind) {
    case "comp": return `Comp it · ${money(o.cost)}`;
    case "push": return "Push";
    case "ease": return "Ease off";
    case "home": return `Send home · saves ${money(o.cost)}`;
    case "callin": return `Call in · ${money(o.cost)}`;
  }
}

/**
 * The one prompt worth showing now, or null: never at 4× or paused-at-4×, never while a problem waits, never one she
 * said "Not now" to tonight.
 */
export function callPrompt(game: GameState, speed: number, incidentLive: boolean, dismissed: ReadonlySet<string>): CallOffer | null {
  if (speed === 4 || incidentLive || game.phase !== "service") return null;
  const top = topCall(content, game);
  if (!top || dismissed.has(callKey(top))) {
    // the next one down, if the top one was waved off
    const rest = callOffers(content, game).filter((o) => !o.why && o.cause && o.urgency > 0 && !dismissed.has(callKey(o))).sort((a, b) => b.urgency - a.urgency);
    return rest[0] ?? null;
  }
  return top;
}

/** Floor markers for the canvas (RestaurantView `calls`). */
export function callMarks(game: GameState): { tables: { tableId: string; text: string }[]; pass?: string } {
  const offers = callOffers(content, game);
  const tables = offers.filter((o) => o.kind === "comp" && o.tableId).map((o) => ({ tableId: o.tableId!, text: `waited ${Math.max(5, (game.tick - (game.customers.find((c) => c.id === o.ref)?.stageTick ?? game.tick)) * 5)} min` }));
  const k = callsOf(game).kitchen;
  const push = offers.find((o) => o.kind === "push" && o.cause);
  const pass = k && game.tick < k.until ? `${k.mode === "push" ? "Pushed" : "Easing off"} · ${(k.until - game.tick) * 5} min`
    : push ? push.cause.replace(" orders waiting for a free cook", " waiting for a cook") : undefined;
  return { tables, ...(pass ? { pass } : {}) };
}

/** Phone peek: the prompt as one line (tap opens the sheet on its row). */
export function CallPeek({ offer, onOpen }: { offer: CallOffer; onOpen: () => void }) {
  return (
    <button type="button" className="servsheet__alert callpeek" onClick={onOpen} data-call-prompt={callKey(offer)}>
      <Icon name="timer" size={20} /><span className="servsheet__alerttext">{offer.cause}</span>
      <span className="servsheet__alertgo callpeek__go">Call?</span>
    </button>
  );
}

/** Tablet/desktop: the prompt as a small card above the panel, with the cost on the button. */
export function CallPromptCard({ offer, send, onNotNow }: { offer: CallOffer; send: (c: Command) => void; onNotNow: () => void }) {
  return (
    <div className="card callprompt" role="status" data-call-prompt={callKey(offer)}>
      <div className="callprompt__why"><Icon name="timer" size={18} /><span>{offer.cause}</span></div>
      <div className="callprompt__what"><b>{offer.label}</b> <span className="small muted">{offer.costText}</span></div>
      <div className="row row--wrap callprompt__btns">
        <button type="button" className="btn btn--primary btn--sm" onClick={() => send(callCommand(offer))}>{callButton(offer)}</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onNotNow}>Not now</button>
      </div>
    </div>
  );
}

function CallRow({ o, send }: { o: CallOffer; send: (c: Command) => void }) {
  return (
    <li className={`callrow ${o.why ? "callrow--wait" : ""}`} data-call={callKey(o)}>
      <div className="callrow__text">
        <div className="callrow__label">{o.label}</div>
        {o.cause && <div className="small callrow__cause">{o.cause}</div>}
        <div className="xs muted">{o.costText}</div>
      </div>
      <button type="button" className="btn btn--sm callrow__go" disabled={!!o.why} onClick={() => send(callCommand(o))} aria-label={o.why ? `${o.label}: ${o.why}` : `${o.label}: ${o.costText}`}>
        {o.why ?? callButton(o)}
      </button>
    </li>
  );
}

/**
 * The calls card. `readOnly` (a career watch) shows nothing; the hands-on note says calls wait while she's on a station
 * (the Service screen is not on screen then: the note is for the Jump in card).
 */
export function CallsPanel({ game, send }: { game: GameState; send: (c: Command) => void }) {
  const [more, setMore] = useState(false);
  const offers = callOffers(content, game);
  const calls = callsOf(game);
  const pressing = offers.filter((o) => o.cause && (o.kind === "comp" || o.kind === "home" || o.kind === "callin")).sort((a, b) => b.urgency - a.urgency);
  const kitchen = offers.filter((o) => o.kind === "push" || o.kind === "ease");
  const staff = offers.filter((o) => (o.kind === "home" || o.kind === "callin") && !pressing.includes(o));
  const k = calls.kitchen && game.tick < calls.kitchen.until ? calls.kitchen : undefined;
  return (
    <div className="card callsp" aria-label="Manager's calls">
      <div className="row">
        <h4 className="spacer">Manager's calls</h4>
        <span className="xs faint">{calls.log.length ? `${calls.log.length} tonight` : "none yet"}</span>
      </div>
      {pressing.length > 0 && <ul className="calllist" aria-label="Calls the floor is asking for">{pressing.slice(0, 4).map((o) => <CallRow key={callKey(o)} o={o} send={send} />)}</ul>}
      <div className="callkitchen">
        <div className="small callkitchen__head">
          <b>Kitchen</b>{" "}
          {k ? <span className="callkitchen__on">{k.mode === "push" ? <Term id="pushKitchen" inline>Pushed</Term> : "Easing off"} until {clockLabel(k.until)}</span>
            : <span className="muted">{kitchen.find((o) => o.cause)?.cause || "Running normally"}</span>}
        </div>
        <ul className="calllist">{kitchen.map((o) => <CallRow key={o.kind} o={o} send={send} />)}</ul>
      </div>
      {staff.length > 0 && (
        <div className="callstaff">
          <button type="button" className="btn btn--ghost btn--sm callstaff__toggle" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Hide the staff calls" : "Send someone home, or call someone in"}
          </button>
          {more && <ul className="calllist">{staff.map((o) => <CallRow key={callKey(o)} o={o} send={send} />)}</ul>}
        </div>
      )}
    </div>
  );
}
