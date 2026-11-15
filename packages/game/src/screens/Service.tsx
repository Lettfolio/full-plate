import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../components/Icon";
import type { Command, CustomerId, GameState, Incident, TableId } from "@full-plate/sim-core";
import { playerAvatar } from "@full-plate/sim-core";
import { PLAYER_ID } from "@full-plate/sim-career";
// R8 review: the floor art (RestaurantView + floorPalette + handson sprites/layers/palette) is a lazy chunk so the
// main chunk stays under budget. The frame loop (which drives the sim clock) starts at once; drawing starts when it lands.
import type { RestaurantView, Highlight } from "../canvas/RestaurantView";
const loadRestaurantView = () => import("../canvas/RestaurantView").then((m) => m.RestaurantView);
// Warm it in idle time after start-up, so the first service never waits on the network.
if (typeof window !== "undefined" && "requestIdleCallback" in window) window.requestIdleCallback(() => { void loadRestaurantView(); });
import { canvasDpr, createPerfMeter, perfEnabled, prefersReducedMotion } from "../lib/perfMeter";
import { content, MINUTES_PER_TICK, SERVICE_TICKS } from "../sim";
import type { AppState, ToastLink } from "../state/gameReducer";
import { createFloorLoad, EASED_NOTE, noteDue, noteShown } from "../lib/floorLoad";
import { MoneyText } from "../components/MoneyText";
import { Stars } from "../components/Stars";
import { IncidentCard, useFadingIncidents } from "../components/IncidentCard";
import { GoalsCard } from "../components/GoalsCard";
import { StaffStrip } from "../components/StaffStrip";
import { modalOpen } from "../lib/modal";
import { clockLabel, WEEKDAY_NAMES, weekdayIndex } from "../lib/calendar";
import { dishName, segmentName } from "../lib/content";
import { coveringPhrase } from "../lib/staff";
import { getSettings, setSettings, startSpeed, useSettings } from "../lib/settings";
import { pointWord, useCoarsePointer, usePhoneNarrow } from "../lib/layout";
import type { FloorCamera } from "../lib/floorCamera";
import { Term } from "../components/Term";
import { TermText } from "../components/TermText";
import { goalsQuiet } from "../lib/goals";
import { DayRhythm } from "../components/DayRhythm";
import { playSfx, setRush, type Sfx } from "../lib/sfx";
import { CountUp } from "../lib/motion";
import { prefsStorage } from "../lib/storage";
// Round 15 (B): the manager's calls (panel, the one prompt, the floor's markers).
import { CallPeek, CallPromptCard, CallsPanel, callKey, callMarks, callPrompt } from "./ServiceCalls";

/** Round 13 (B): the upright phone's service panel is a bottom sheet in one of three heights (remembered per device). */
export type SheetState = "peek" | "half" | "full";
export const SHEET_STATES: readonly SheetState[] = ["peek", "half", "full"];
const SHEET_KEY = "full-plate:service-sheet:v1";
export function readSheet(): SheetState {
  try { const v = prefsStorage().getItem(SHEET_KEY); return v === "half" || v === "full" ? v : "peek"; } catch { return "peek"; }
}
// R13 review: through lib/storage.ts (E) — namespaced on Pages and migrated with the rest; memory when blocked.
function writeSheet(v: SheetState): void { try { prefsStorage().setItem(SHEET_KEY, v); } catch { /* full: this visit only */ } }
/** Round 13 (B): the next sheet height for a key on the handle (null: not ours). */
export function sheetKey(state: SheetState, key: string): SheetState | null {
  const i = SHEET_STATES.indexOf(state);
  if (key === "ArrowUp" || key === "PageUp") return SHEET_STATES[Math.min(2, i + 1)]!;
  if (key === "ArrowDown" || key === "PageDown") return SHEET_STATES[Math.max(0, i - 1)]!;
  if (key === "Home") return "peek";
  if (key === "End") return "full";
  return null;
}
const SHEET_WORD: Record<SheetState, string> = { peek: "Show more", half: "Show all", full: "Show the floor" };

/** Round 7: an hour of service in ticks (for the live summary's "this hour" trend). */
export const HOUR_TICKS = Math.max(1, Math.round(60 / MINUTES_PER_TICK));

/** What changed over the last hour, from samples taken at each tick (UI memory only). */
export function hourTrend(samples: ReadonlyMap<number, number>, tick: number, now: number): number | undefined {
  const then = samples.get(Math.max(0, tick - HOUR_TICKS));
  return then === undefined || tick < HOUR_TICKS ? undefined : now - then;
}

const SPEED_ICON: Record<number, IconName> = { 0: "pause", 1: "play", 2: "fastForward", 4: "fastest" };
const SPEED_WORD: Record<number, string> = { 0: "Pause", 1: "Normal", 2: "Fast", 4: "Fastest" };

interface Props {
  game: GameState;
  app: AppState;
  send: (cmd: Command) => void;
  runTicks: (n: number) => void;
  /** Show a short message (used for incidents at 4x instead of pausing). */
  notify?: (text: string, link?: ToastLink) => void;
  /**
   * Round 3, employee shift without hands-on (no sim hook, a manager rung, or a day off): a read-only "watch your
   * shift". The owner answers incidents, comp and 86 are hidden, and the player's sprite is ringed.
   */
  watch?: { title: string; note?: string; playerStaffId?: string; onPlay?: () => void; playLabel?: string };
  /** Round 3, owner: "Jump in" mounts the hands-on canvas for the rest of the service. */
  onJumpIn?: (role: "chef" | "server" | "bar") => void;
  /** "Skip to end of shift": run the remaining ticks now. */
  onSkip?: () => void;
}

/**
 * Round 12 (A): a service rush — three or more parties queueing or five or more tickets on the rail (one ticket a
 * party, as the pass draws them; a party of four is one ticket, not four). It ends a little lower
 * (two parties, three tickets), so the tint and the music's tempo don't flicker on the edge.
 */
export function rushNow(wasRush: boolean, queueParties: number, tickets: number): boolean {
  return wasRush ? queueParties >= 2 || tickets >= 4 : queueParties >= 3 || tickets >= 5;
}

/** Round 12 (A): the service's sound effects, at most one of a kind every `gap` ms (4× would otherwise chatter). */
const sfxAt: Partial<Record<Sfx, number>> = {};
function cue(kind: Sfx, gap = 450): void {
  const now = performance.now();
  if (now - (sfxAt[kind] ?? -1e9) < gap) return;
  sfxAt[kind] = now;
  playSfx(kind);
}

/** Space/1/2/4 shortcuts must not hijack a focused control: Space on a button should press it. */
export function shortcutsBlocked(target: EventTarget | null): boolean {
  if (modalOpen()) return true; // keys belong to the open sheet
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.closest("button, a[href], input, select, textarea, [role=button], [role=radio], [role=tab], [role=checkbox]") !== null;
}

/** What to draw a pulsing ring around for an incident: its table (directly or via its customer) and staff member. */
export function incidentHighlight(game: GameState, inc: Incident): Highlight {
  const tableIds: TableId[] = [];
  const customerIds: CustomerId[] = [];
  if (inc.tableId) tableIds.push(inc.tableId);
  if (inc.customerId) {
    const c = game.customers.find((x) => x.id === inc.customerId);
    if (c?.tableId && c.stage !== "queue") tableIds.push(c.tableId);
    else if (c) customerIds.push(c.id);
  }
  return { tableIds, customerIds, staffIds: inc.staffId ? [inc.staffId] : [] };
}

/** Speed after an INCIDENT_STARTED: pause at 1x/2x when auto-pause is on; never at 4x (toast instead). */
export function speedAfterIncident(speed: Speed, autoPause: boolean): { speed: Speed; toast: boolean } {
  if (speed === 0) return { speed, toast: false };
  if (speed === 4) return { speed, toast: true };
  return autoPause ? { speed: 0, toast: false } : { speed, toast: false };
}

export const SPEEDS = [0, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];
/** Ticks per real second at 1x. 120 ticks → one service ≈ 60 s at 1x, 15 s at 4x. */
export const TICKS_PER_SECOND_1X = 2;

/**
 * Converts elapsed real time into a whole number of sim ticks, carrying the remainder.
 * Exported for tests. Caps a single frame at 8 ticks so a backgrounded tab doesn't fast-forward.
 */
export function ticksDue(carry: number, dtMs: number, speed: number): { n: number; carry: number } {
  if (speed <= 0) return { n: 0, carry: 0 };
  const acc = carry + (Math.min(dtMs, 250) / 1000) * TICKS_PER_SECOND_1X * speed;
  const n = Math.min(8, Math.floor(acc + 1e-9)); // epsilon: 60 frames × (1/60 s) must make exactly 2 ticks
  return { n, carry: Math.max(0, acc - n) };
}

function stageText(c: GameState["customers"][number]): string {
  switch (c.stage) {
    case "seated": return "Reading the menu";
    case "ordered": return `Waiting for ${c.order.map((d) => dishName(content, d)).join(", ") || "food"}`;
    case "eating": return "Tucking in";
    case "paying": return "Asking for the bill";
    default: return "";
  }
}
function stageShort(c: GameState["customers"][number]): string {
  return c.stage === "seated" ? "menus" : c.stage === "ordered" ? "waiting" : c.stage === "eating" ? "eating" : c.stage === "paying" ? "bill" : "";
}

export function Service({ game, app, send, runTicks, notify, watch, onJumpIn, onSkip }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<RestaurantView | null>(null);
  const tickerRef = useRef<HTMLDivElement>(null);
  const [speed, setSpeedRaw] = useState<Speed>(() => startSpeed(getSettings(), game.difficulty));
  // Round 11 (D, U10): a speed the player picks is remembered for the next service (Settings › Service starts at).
  const pickSpeed = (sp: Speed) => {
    setSpeedRaw(sp);
    if (sp !== 0 && (getSettings().defaultSpeed !== sp || !getSettings().speedPicked)) setSettings({ defaultSpeed: sp, speedPicked: true });
  };
  const setSpeed = setSpeedRaw;
  const tap = pointWord(useCoarsePointer());
  const [selected, setSelected] = useState<CustomerId | null>(null);
  const [hoverTable, setHoverTable] = useState<TableId | null>(null);
  const [focusIncident, setFocusIncident] = useState<string | null>(null);
  const [settings] = useSettings();
  // Round 13 (B): an upright phone gets the floor to itself, a bottom sheet for the panel and a floor camera.
  const phone = usePhoneNarrow();
  const [sheet, setSheetRaw] = useState<SheetState>(readSheet);
  const setSheet = (v: SheetState) => { setSheetRaw(v); writeSheet(v); };
  const floorRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<FloorCamera | null>(null);
  const [viewReady, setViewReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const bodyId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  // the floor stops just above the sheet's peek, whatever its height (Bigger text, a career watch card)
  useEffect(() => {
    const peek = peekRef.current, root = rootRef.current;
    if (!phone || !peek || !root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => root.style.setProperty("--servsheet-peek", `${Math.ceil(peek.getBoundingClientRect().height)}px`));
    ro.observe(peek);
    return () => { ro.disconnect(); root.style.removeProperty("--servsheet-peek"); };
  }, [phone]);

  const cards = useFadingIncidents(game.incidents);
  const liveIncidents = cards.filter((c) => !c.leaving).map((c) => c.inc);
  // Ring every live incident's subject; the hovered/focused card's subject rings harder.
  const highlight: Highlight = { tableIds: [], customerIds: [], staffIds: [], strong: [] };
  for (const inc of liveIncidents) {
    const one = incidentHighlight(game, inc);
    highlight.tableIds.push(...one.tableIds); highlight.customerIds.push(...one.customerIds); highlight.staffIds.push(...one.staffIds);
    if (inc.id === focusIncident) highlight.strong!.push(...one.tableIds, ...one.customerIds, ...one.staffIds);
  }
  if (watch?.playerStaffId && game.staff.some((x) => x.id === watch.playerStaffId)) {
    highlight.staffIds.push(watch.playerStaffId);
    highlight.strong!.push(watch.playerStaffId);
  }

  const watchRef = useRef(!!watch);
  watchRef.current = !!watch;
  // latest values for the rAF loop without restarting it
  // Round 10 review: a career player on the floor wears the look they picked (the portrait on My shift).
  const career = app.meta.career;
  const mine = career ? playerAvatar(career.look ?? 0, career.role) : undefined;
  const playerLook = mine ? { id: PLAYER_ID, skin: mine.skin, hair: mine.hair } : undefined;
  // Round 15 (B): "Not now" on a call prompt holds for the rest of tonight (UI memory, by day).
  const [notNow, setNotNow] = useState<{ day: number; keys: ReadonlySet<string> }>({ day: game.day, keys: new Set() });
  const waved = notNow.day === game.day ? notNow.keys : new Set<string>();
  // Round 15 review: no calls in a daily challenge (it scores the plain game; the reducer drops a hand-sent one too)
  const noCalls = !!watch || !!app.meta.challenge || app.meta.mode === "career";
  const prompt = noCalls ? null : callPrompt(game, speed, liveIncidents.length > 0, waved);
  const marks = noCalls ? undefined : callMarks(game);
  const live = useRef({ game, speed, selected, hoverTable, runTicks, highlight, playerLook, phone, marks });
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  live.current = { game, speed, selected, hoverTable, runTicks, highlight, playerLook, phone, marks };

  // Incident alert: pause (1x/2x, if enabled) or a toast (4x). Fires once per INCIDENT_STARTED.
  const lastAlert = useRef(app.incidentAlert.seq);
  useEffect(() => {
    if (app.incidentAlert.seq === lastAlert.current) return;
    lastAlert.current = app.incidentAlert.seq;
    if (watchRef.current) return; // the owner deals with it
    const next = speedAfterIncident(live.current.speed, settings.autoPause);
    if (next.speed !== live.current.speed) setSpeed(next.speed);
    // Paused for a decision: put keyboard focus on the new card's first available option (only if focus isn't
    // already in a text field), so Tab/Enter users and screen readers land on the choice.
    if (next.speed === 0 && app.incidentAlert.incidentId) {
      const id = app.incidentAlert.incidentId;
      window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        document.querySelector<HTMLButtonElement>(`[data-incident="${CSS.escape(id)}"] .incident__opt:not(:disabled)`)?.focus();
      });
    }
    if (next.toast) {
      const inc = game.incidents?.find((i) => i.id === app.incidentAlert.incidentId);
      // Round 11 (U4): the card isn't always on the right (narrow screens stack it), so don't say where.
      notify?.(`${inc?.title ?? "Something's come up"} — choose what to do on its card.`);
    }
  }, [app.incidentAlert, settings.autoPause, game.incidents, notify]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const stage = stageRef.current!;
    let view: RestaurantView | null = null;
    let disposed = false;
    const fit = () => {
      if (camRef.current) { camRef.current.fit(); return; }
      // R13-B: the canvas's own box (inside the stage's border), so the room is drawn 1:1, never 2–3 px squeezed
      const box = floorRef.current, r = stage.getBoundingClientRect();
      view?.resize(box?.clientWidth || r.width, box?.clientHeight || r.height, canvasDpr());
    };
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    void loadRestaurantView().then((RV) => {
      if (disposed) return;
      view = new RV(canvas);
      viewRef.current = view;
      fit();
      setViewReady(true);
    });

    // Round 12 (E): regulars and the food blogger are named guests on the owner's floor (a tag when tapped).
    let names: ((g: GameState) => ReadonlyMap<CustomerId, string>) | undefined;
    if (app.meta.mode !== "career") void import("../lib/regulars").then((m) => { names = m.floorNames; });
    // Round 8: `?perf=1` draws a frame-time counter in the corner (off by default)
    const perf = perfEnabled() ? createPerfMeter("floor") : undefined;
    // Round 13 (A): a sustained slow floor eases off the small effects (never the sim) and says so once (lib/floorLoad.ts)
    const load = createFloorLoad(() => { if (noteDue()) { noteShown(); notifyRef.current?.(EASED_NOTE, "animations"); } });
    let raf = 0;
    let last = performance.now();
    let carry = 0;
    const frame = (now: number) => {
      perf?.begin(performance.now());
      const L = live.current;
      const modal = modalOpen();
      const due = ticksDue(carry, now - last, modal ? 0 : L.speed); // a sheet over service holds the clock
      carry = due.carry;
      last = now;
      if (due.n > 0) L.runTicks(due.n);
      const still = prefersReducedMotion() || !getSettings().animations;
      const juice = load.frame(now, !!view && L.speed > 0 && !still && !modal);
      view?.render(L.game, { content, ...(L.playerLook ? { playerLook: L.playerLook } : {}), speed: L.speed, selected: L.selected, hoverTable: L.hoverTable, highlight: L.highlight, now, reducedMotion: still, juice, ...(names ? { guestNames: names(L.game) } : {}), ...(L.phone ? { density: "phone" as const } : {}), ...(L.marks ? { calls: L.marks } : {}) });
      if (perf && view) { perf.end(performance.now()); perf.draw(canvas.getContext("2d")!, 6, 6); (globalThis as { __fpFloorJuice?: string }).__fpFloorJuice = juice; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { disposed = true; cancelAnimationFrame(raf); ro.disconnect(); viewRef.current = null; };
  }, []);

  // Round 13 (B): the phone floor's camera (lazy): attached on an upright phone, detached when the phone turns.
  useEffect(() => {
    const view = viewRef.current, scroller = floorRef.current, canvas = canvasRef.current;
    if (!phone || !viewReady || !view || !scroller || !canvas) return;
    let gone = false;
    void import("../lib/floorCamera").then(({ createFloorCamera }) => {
      if (gone) return;
      camRef.current = createFloorCamera({ scroller, canvas, view, tableCount: () => live.current.game.tables.length, dpr: canvasDpr, onZoom: setZoom });
      camRef.current.fit();
    });
    return () => {
      gone = true;
      camRef.current?.destroy(); camRef.current = null; setZoom(1);
      const box = floorRef.current;
      if (box) viewRef.current?.resize(box.clientWidth, box.clientHeight, canvasDpr());
    };
  }, [phone, viewReady]);
  // more tables bought mid-game make the phone room taller
  useEffect(() => { camRef.current?.fit(); }, [game.tables.length]);

  // keyboard: space = pause/resume, 1/2/4 = speeds (not while a control has focus)
  useEffect(() => {
    let resume: Speed = startSpeed(getSettings(), live.current.game.difficulty);
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") { setSelected(null); return; }
      if (shortcutsBlocked(e.target)) return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpeed((s) => { if (s) { resume = s; return 0; } return resume; });
      } else if (e.key === "1") pickSpeed(1);
      else if (e.key === "2") pickSpeed(2);
      else if (e.key === "3" || e.key === "4") pickSpeed(4);
      // Round 13 (B): the phone floor's zoom
      else if (camRef.current && (e.key === "+" || e.key === "=")) camRef.current.zoomBy(1.25);
      else if (camRef.current && (e.key === "-" || e.key === "_")) camRef.current.zoomBy(0.8);
      else if (camRef.current && e.key === "0") camRef.current.reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Round 12 (A): sounds for what just happened on the floor (the bell when a plate is up, the till, a 5-star table).
  useEffect(() => {
    for (const e of app.lastEvents) {
      if (e.type === "DISH_PLATED") cue("orderUp", 700);
      else if (e.type === "CUSTOMER_PAID") cue(e.rating >= 5 ? "review" : "paid");
    }
  }, [app.lastEvents]);

  // auto-scroll the ticker
  useEffect(() => {
    const el = tickerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [app.ticker.length]);

  // drop selection when the party leaves
  const sel = selected ? game.customers.find((c) => c.id === selected && c.stage !== "left" && c.tableId) : undefined;
  useEffect(() => { if (selected && !sel) setSelected(null); }, [selected, sel]);

  const toLocal = (e: React.MouseEvent) => {
    if (camRef.current) return camRef.current.toLogical(e.clientX, e.clientY);
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onClick = (e: React.MouseEvent) => {
    if (camRef.current?.swallowClick()) return; // the end of a drag, not a tap
    const p = toLocal(e);
    const hit = viewRef.current?.pick(game, p.x, p.y);
    setSelected(hit?.customerId ?? null);
  };
  const onMove = (e: React.MouseEvent) => {
    const p = toLocal(e);
    const hit = viewRef.current?.pick(game, p.x, p.y);
    const t = hit?.customerId ? hit.tableId : null;
    if (t !== hoverTable) setHoverTable(t);
  };

  const t = game.todays;
  const covers = t.covers ?? 0;
  const walkouts = t.walkouts ?? 0;
  const avg = app.ratings.count ? app.ratings.sum / app.ratings.count : 0;
  const queueing = game.customers.filter((c) => c.stage === "queue").reduce((a, c) => a + c.partySize, 0);
  const seatedParties = game.customers.filter((c) => c.tableId && c.stage !== "left" && c.stage !== "queue").length;
  const progress = Math.min(1, game.tick / SERVICE_TICKS);
  // Round 12 (A): the rush (header tint, the music's tempo and hat line, a cue in and out).
  const rushRef = useRef(false);
  const rush = rushNow(rushRef.current, game.customers.filter((c) => c.stage === "queue").length, new Set(game.tickets.filter((x) => x.ticksRemaining > 0).map((x) => x.customerId)).size);
  useEffect(() => {
    if (rushRef.current === rush) return;
    rushRef.current = rush;
    setRush(rush);
    cue(rush ? "rushOn" : "rushOff", 2000);
  }, [rush]);
  useEffect(() => () => setRush(false), []);
  // Live summary trend: one sample per tick of covers / walk-outs / queue (cosmetic memory, reset each day).
  const samples = useRef<{ day: number; covers: Map<number, number>; walk: Map<number, number>; queue: Map<number, number> }>({ day: -1, covers: new Map(), walk: new Map(), queue: new Map() });
  if (samples.current.day !== game.day) samples.current = { day: game.day, covers: new Map(), walk: new Map(), queue: new Map() };
  if (!samples.current.covers.has(game.tick)) {
    samples.current.covers.set(game.tick, covers);
    samples.current.walk.set(game.tick, walkouts);
    samples.current.queue.set(game.tick, queueing);
  }
  const trend = {
    covers: hourTrend(samples.current.covers, game.tick, covers),
    walk: hourTrend(samples.current.walk, game.tick, walkouts),
    queue: hourTrend(samples.current.queue, game.tick, queueing),
  };
  const selIndex = sel ? game.tables.findIndex((x) => x.id === sel.tableId) + 1 : 0;
  const covering = game.ownerCovering ?? [];
  const seated = game.customers
    .filter((c) => c.tableId && c.stage !== "left" && c.stage !== "queue")
    .map((c) => ({ c, n: game.tables.findIndex((x) => x.id === c.tableId) + 1 }))
    .sort((a, b) => a.n - b.n);

  const watchCard = watch ? (
    <div className="card watchcard" role="status">
              <div className="row">
                <span aria-hidden="true">👀</span>
                <b className="spacer">{watch.title}</b>
              </div>
              {watch.note && <div className="small muted">{watch.note}</div>}
              <div className="row row--wrap" style={{ marginTop: 8 }}>
                {watch.onPlay && <button className="btn btn--primary watchcard__play" onClick={watch.onPlay}>{watch.playLabel ?? "Play my shift"}</button>}
                {onSkip && <button className="btn btn--sm" onClick={onSkip}>Skip to end of shift</button>}
              </div>
            </div>
  ) : null;
  const speedDeck = (
    <div className="speeds speeds--deck" role="group" aria-label="Speed">
              {SPEEDS.map((sp) => (
                <button key={sp} className={`speed speed--${sp}`} aria-pressed={speed === sp} aria-label={sp === 0 ? "Pause" : `Speed ${sp}x`} onClick={() => pickSpeed(sp)} title={sp === 0 ? "Pause (Space)" : `${SPEED_WORD[sp]} (${sp === 4 ? "4" : sp})`}>
                  <span className="speed__icon" aria-hidden="true"><Icon name={SPEED_ICON[sp]!} size={20} /></span>
                  <span className="speed__word">{sp === 0 ? (speed === 0 ? "Paused" : "Pause") : `${sp}×`}</span>
                </button>
              ))}
            </div>
  );
  // Round 13 (B): the peek's "one most urgent thing": the newest problem to answer, else that you're covering a job,
  // else the clock and tonight's numbers.
  const firstLive = liveIncidents[0];
  const openIncident = (id: string) => {
    if (sheet === "peek") setSheet("half");
    window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-incident="${CSS.escape(id)}"] .incident__opt:not(:disabled)`)?.focus());
  };
  // Round 15 (B): a call prompt opens the half sheet on its row (the cost is on the row's button).
  const openCall = (key: string) => {
    if (sheet === "peek") setSheet("half");
    window.requestAnimationFrame(() => (document.querySelector<HTMLButtonElement>(`[data-call="${CSS.escape(key)}"] .callrow__go:not(:disabled)`) ?? document.querySelector<HTMLButtonElement>(".callsp .callrow__go:not(:disabled)"))?.focus());
  };
  const urgent = firstLive ? (
    <button type="button" className="servsheet__alert" onClick={() => openIncident(firstLive.id)}>
      <Icon name="warning" size={20} /><span className="servsheet__alerttext">{firstLive.title}</span>
      <span className="servsheet__alertgo">{liveIncidents.length > 1 ? `+${liveIncidents.length - 1} · ` : ""}Decide</span>
    </button>
  ) : prompt ? (
    <CallPeek offer={prompt} onOpen={() => openCall(callKey(prompt))} />
  ) : covering.length > 0 ? (
    <span className="servsheet__line servsheet__line--amber" role="status"><Icon name="warning" size={18} /><span>You're watching · covering {coveringPhrase(covering)}, slowly</span></span>
  ) : (
    <span className="servsheet__line"><b>{clockLabel(game.tick)}</b>{rush && <span className="rushchip">Rush on</span>}<span>{covers} served</span>{walkouts > 0 && <span className="servsheet__bad">{walkouts} walked out</span>}</span>
  );

  return (
    <div ref={rootRef} className={`service ${rush ? "service--rush" : ""}`} data-rush={rush ? "1" : undefined}>
      <div className="service__stage" ref={stageRef}>
        {/* Round 13 (B): the canvas sits in a scroller: on an upright phone it pans and zooms there (lib/floorCamera) */}
        <div className="service__floor" ref={floorRef} style={{ position: "absolute", inset: 0 }}>
        <canvas
          ref={canvasRef}
          onClick={onClick}
          onMouseMove={onMove}
          onMouseLeave={() => setHoverTable(null)}
          style={{ cursor: hoverTable ? "pointer" : "default" }}
          aria-label={`Restaurant floor: ${seatedParties} tables in use, ${queueing} people queueing outside. ${tap} a table to select it.`}
          role="img"
        />
        </div>
        {speed === 0 && <div className="paused-badge">PAUSED</div>}
        {phone && (
          <div className="floorzoom" role="group" aria-label="Floor zoom">
            <button type="button" className="mapbtn" aria-label="Zoom in on the floor" disabled={zoom >= 2.49} onClick={() => camRef.current?.zoomBy(1.4)}>+</button>
            <button type="button" className="mapbtn" aria-label="Zoom out on the floor" disabled={zoom <= 1.01} onClick={() => camRef.current?.zoomBy(1 / 1.4)}>−</button>
            {zoom > 1.01 && <button type="button" className="mapbtn" aria-label="Reset the floor view" onClick={() => camRef.current?.reset()}>
              <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 8V4h4M16 12v4h-4M4 4l5 5M16 16l-5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>}
          </div>
        )}
      </div>

      <aside className={`service__side ${phone ? "service__side--sheet" : ""}`} data-sheet={phone ? sheet : undefined} aria-label={phone ? "Service panel" : undefined}>
        {phone && (
          <div className="servsheet__peek" ref={peekRef}>
            <SheetHandle state={sheet} onChange={setSheet} controls={bodyId} />
            {watch ? watchCard : (
              <div className="servsheet__urgent">
                {urgent}
                {onSkip && <button className="btn service__skip servsheet__skip" data-main-action aria-label="Skip to evening" onClick={onSkip}><Icon name="fastest" size={20} />Skip</button>}
              </div>
            )}
            {!watch && onJumpIn && <PeekJumpIn game={game} onJumpIn={onJumpIn} />}
            {speedDeck}
          </div>
        )}
        <SheetBody phone={phone} hidden={phone && sheet === "peek"} id={bodyId}>
        {!watch && <DayRhythm beat="service" weekday={WEEKDAY_NAMES[weekdayIndex(game.day)]!} compact />}
        {!phone && watchCard}
        {cards.length > 0 && (
          <div className="incidents" aria-label="Problems to deal with">
            {cards.map(({ inc, leaving }) => (
              <IncidentCard key={inc.id} incident={inc} leaving={leaving} tick={game.tick} cash={game.cash} send={watch ? () => {} : send} onFocusSubject={setFocusIncident} readOnly={!!watch} />
            ))}
          </div>
        )}
        {/* R15-B: on a phone the calls panel comes first in the sheet (its prompt is in the peek) */}
        {phone && !noCalls && <CallsPanel game={game} send={send} />}

        <div className="card" style={{ padding: 14 }}>
          <div className="clock">
            <div>
              <div className="clock__day">{WEEKDAY_NAMES[weekdayIndex(game.day)]}{rush && <span className="rushchip" role="status">Rush on</span>}</div>
              <div className="clock__time" aria-live="off">{clockLabel(game.tick)}</div>
            </div>
            <div className="clock__track">
              <div className="clock__bar"><div className="clock__fill" style={{ width: `${progress * 100}%` }} /></div>
              <div className="clock__ends"><span>12:00 open</span><span>22:00 close</span></div>
            </div>
          </div>
          <StaffStrip game={game} send={send} readOnly={!!watch} />
          {!phone && speedDeck}
          {/* Round 11 (D, U10): the owner can skip the rest of tonight — the same ticks run at once (problems left
              unanswered sort themselves out, as when watching), so the evening is exactly what watching would give. */}
          {!phone && !watch && onSkip && (
            <button className="btn service__skip" data-main-action onClick={onSkip}>
              <Icon name="fastest" size={20} />Skip to evening
            </button>
          )}
        </div>

        {/* R15-B: the one call prompt on a tablet/desktop, under the clock card so it never moves the speeds */}
        {!phone && prompt && <CallPromptCard offer={prompt} send={send} onNotNow={() => setNotNow({ day: game.day, keys: new Set([...waved, callKey(prompt)]) })} />}
        {covering.length > 0 && (
          <div className="banner banner--amber" role="status">
            <Icon name="warning" size={22} />
            <span>You're covering {coveringPhrase(covering)} yourself — expect slow food.</span>
          </div>
        )}

        {/* Round 7: the live summary — four things a child can read at a glance, each with what changed this hour. */}
        <div className="livesum" aria-label="Service so far">
          <LiveTile icon="service" label={<Term id="covers" inline>Served</Term>} value={<CountUp value={covers} />} trend={trend.covers} good="up" />
          <LiveTile icon="smile" label="Happy" value={app.ratings.count ? <><span className="livesum__stars"><Stars rating={avg} size={15} /></span> {avg.toFixed(1)}</> : "—"} />
          <LiveTile icon="timer" label="Waiting" value={queueing} trend={trend.queue} good="down" />
          <LiveTile key={`walk-${walkouts}`} icon="walkOut" label="Walked out" value={walkouts} trend={trend.walk} good="down" bad={walkouts > 0} flashKey={walkouts} />
        </div>
        <div className="livesum__till">Takings so far <MoneyText pence={t.revenue ?? 0} whole countUp="change" /></div>
        {/* R15-B: beside the floor on a tablet or desktop */}
        {!phone && !noCalls && <CallsPanel game={game} send={send} />}
        {!watch && onJumpIn && (
          <div className="card jumpin">
            <div className="row">
              <Icon name="chefHat" size={22} />
              <b className="spacer">Jump in</b>
              <span className="xs faint">for the rest of service</span>
            </div>
            <div className="row row--wrap" style={{ marginTop: 6 }}>
              <button className="btn btn--sm" onClick={() => onJumpIn("chef")}>On the <Term id="pass" inline inButton>pass</Term></button>
              <button className="btn btn--sm" onClick={() => onJumpIn("server")}>On the floor</button>
              <button className="btn btn--sm" onClick={() => onJumpIn("bar")}>Behind the bar</button>
            </div>
            {/* R15-B */}{!noCalls && <div className="xs muted jumpin__calls">Manager's calls wait while you're on a station; anything running (a pushed kitchen, someone on the way in) carries on.</div>}
          </div>
        )}
        <GoalsCard goals={game.goals} justDone={app.goalsJustDone} collapsible quiet={goalsQuiet(game.day, game.goals)} />

        <div className="card" style={{ padding: 12, flex: 1, display: "flex", flexDirection: "column", minHeight: 160 }}>
          <div className="row" style={{ marginBottom: 6 }}>
            <h4 className="spacer">What's happening</h4>
            <span className="xs faint">{queueing} queueing · {seatedParties} tables in</span>
          </div>
          <div className="ticker" ref={tickerRef} aria-live="polite" aria-relevant="additions">
            {app.ticker.length === 0 && <div className="ticker__empty">Doors open at noon. Customers will start drifting in…</div>}
            {app.ticker.map((l, i, all) => (
              // R12-A: keyed by time and order within that minute (not list position), so trimming old lines
              // doesn't re-mount — and re-slide — every line on screen.
              <div key={`${l.day}-${l.tick}-${tickOrdinal(all, i)}`} className={`ticker__line ticker__line--${l.kind}`}>
                <time>{clockLabel(l.tick)}</time>
                <span><TermText text={l.text} /></span>
              </div>
            ))}
          </div>
        </div>

        {!watch && <div className="card actions" style={{ padding: 12 }}>
          <h4>Manager's actions</h4>
          {sel ? (
            <div className="selected">
              <div className="spacer">
                <div style={{ fontWeight: 800 }}>Table {selIndex} · {sel.partySize} {segmentName(content, sel.segment).toLowerCase()}</div>
                <div className="xs muted">
                  {stageText(sel)}
                  {" · patience "}{Math.round(sel.patience)}
                </div>
              </div>
              <button className="btn btn--primary btn--sm" disabled={!!sel.comped} onClick={() => send({ type: "COMP_TABLE", customerId: sel.id })} title="Their meal is on the house: big happiness boost, no revenue">
                {sel.comped ? <><Term id="comp" inline inButton>Comped</Term> ✓</> : <><Term id="comp" inline inButton>Comp</Term> this table</>}
              </button>
            </div>
          ) : (
            <div className="selected__none">{tap} a table on the floor, or pick one below.</div>
          )}
          {seated.length > 0 && (
            <ul className="tablelist" aria-label="Seated tables (Tab to move, Enter to select)">
              {seated.map(({ c, n }) => (
                <li key={c.id}><button
                  aria-pressed={sel?.id === c.id}
                  aria-label={`Table ${n}: ${c.partySize} ${segmentName(content, c.segment).toLowerCase()}, ${stageText(c).toLowerCase()}, patience ${Math.round(c.patience)}`}
                  className="tablelist__item"
                  onClick={() => setSelected(sel?.id === c.id ? null : c.id)}
                  onFocus={() => setHoverTable(c.tableId ?? null)}
                  onBlur={() => setHoverTable(null)}
                >
                  <b>T{n}</b>
                  <span className="spacer">{c.partySize} · {stageShort(c)}</span>
                  <span className={`patience-dot patience-dot--${c.patience < 34 ? "low" : c.patience < 67 ? "mid" : "ok"}`} aria-hidden="true" />
                </button></li>
              ))}
            </ul>
          )}
          <div className="xs faint" style={{ fontWeight: 800 }}>
            <Term id="eightySix" inline>86</Term> a dish for the rest of today
          </div>
          <div className="eightysix">
            {game.menu.filter((m) => m.active).map((m) => {
              const off = (game.eightySixed ?? []).includes(m.dishId);
              const name = dishName(content, m.dishId);
              return (
                <div key={m.dishId} className={`eightysix__row ${off ? "eightysix__row--off" : ""}`}>
                  <span>{name}</span>
                  <MoneyText pence={m.price} className="xs muted" />
                  <button
                    className="btn btn--ghost btn--sm"
                    disabled={off}
                    onClick={() => { send({ type: "EIGHTY_SIX", dishId: m.dishId }); playSfx("eightySix"); }}
                    title={off ? `${name} is 86'd for today` : `86 ${name}: stop selling it for the rest of today (back on tomorrow)`}
                    aria-label={off ? `${name} is 86'd for today` : `86 ${name} (take it off for today)`}
                  >
                    <Term id="eightySix" inline inButton="passive">{off ? "86'd" : "86"}</Term>
                  </button>
                </div>
              );
            })}
          </div>
        </div>}
        </SheetBody>
      </aside>
    </div>
  );
}

/** How many earlier lines share this line's day and tick (a stable part of its key). */
function tickOrdinal(all: readonly { day: number; tick: number }[], i: number): number {
  let n = 0;
  for (let j = i - 1; j >= 0 && all[j]!.tick === all[i]!.tick && all[j]!.day === all[i]!.day; j--) n++;
  return n;
}

/** One live-summary tile: icon, label, big value, and "▲ 3 this hour" coloured by whether up is good. */
function LiveTile({ icon, label, value, trend, good, bad = false, flashKey }: { icon: IconName; label: React.ReactNode; value: React.ReactNode; trend?: number | undefined; good?: "up" | "down"; bad?: boolean; flashKey?: number }) {
  const dir = trend === undefined || trend === 0 ? "flat" : trend > 0 ? "up" : "down";
  const tone = dir === "flat" ? "flat" : (dir === good ? "good" : "bad");
  return (
    <div className={`livesum__tile ${bad ? "livesum__tile--bad" : ""}`} data-flash={flashKey ? "1" : undefined}>
      <span className="livesum__icon" aria-hidden="true"><Icon name={icon} size={22} /></span>
      <div className="livesum__k">{label}</div>
      <div className="livesum__v">{value}</div>
      {trend !== undefined && (
        <div className={`livesum__trend livesum__trend--${tone}`}>
          {dir !== "flat" && <Icon name={dir === "up" ? "trendUp" : "trendDown"} size={16} />}{dir === "flat" ? "steady" : `${Math.abs(trend)} this hour`}
        </div>
      )}
    </div>
  );
}

/**
 * Round 14 (E, U4): the hands-on way in, at the sheet's peek on an upright phone (Jump in sat below the fold at half
 * and was hidden at peek). One chip: "Cook it yourself" when there's no chef on (or by default), "Serve it yourself"
 * when the kitchen is staffed but the floor isn't. It is the loud one on days 1–3 and whenever no chef is on; after
 * that it is a quiet outline chip. The full Jump in card (all three roles) is still in the sheet's body.
 */
export function peekJumpRole(game: GameState): { role: "chef" | "server"; label: string; loud: boolean } {
  const today = weekdayIndex(game.day);
  const on = game.staff.filter((s) => s.rota[today]);
  const chefOn = on.some((s) => s.role === "chef");
  const serverOn = on.some((s) => s.role === "server");
  const role = chefOn && !serverOn ? "server" : "chef";
  return { role, label: role === "chef" ? "Cook it yourself" : "Serve it yourself", loud: game.day <= 2 || !chefOn }; // game.day is 0-based: Days 1–3
}
function PeekJumpIn({ game, onJumpIn }: { game: GameState; onJumpIn: (role: "chef" | "server" | "bar") => void }) {
  const j = peekJumpRole(game);
  return (
    <div className="servsheet__jumps">{/* R15-C: the bar shift from the peek too (it was only in the sheet's Jump in card) */}
      <button type="button" className={`servsheet__jump ${j.loud ? "servsheet__jump--loud" : ""}`} onClick={() => onJumpIn(j.role)}>
        <Icon name="chefHat" size={20} /><span className="servsheet__jumplabel">{j.label}</span><span className="servsheet__jumpnote">for the rest of tonight</span>
      </button>
      <button type="button" className="servsheet__jump servsheet__jump--bar" aria-label="Run the bar yourself, for the rest of tonight" onClick={() => onJumpIn("bar")}>
        <Icon name="glass" size={20} /><span aria-hidden="true">Bar</span>
      </button>
    </div>
  );
}

/**
 * Round 13 (B): the sheet's grab handle: a button (Enter/Space step through peek → half → full → peek; arrow keys,
 * Page Up/Down, Home and End pick a height) that can also be dragged up and down with a finger.
 */
function SheetHandle({ state, onChange, controls }: { state: SheetState; onChange: (s: SheetState) => void; controls: string }) {
  const drag = useRef<{ y: number; id: number; moved: boolean } | null>(null);
  const next = SHEET_STATES[(SHEET_STATES.indexOf(state) + 1) % 3]!;
  return (
    <button
      type="button"
      className="servsheet__handle"
      aria-expanded={state !== "peek"}
      aria-controls={controls}
      aria-label={`Service panel: ${state === "peek" ? "speed and the one thing to watch" : state === "half" ? "half open" : "fully open"}. ${SHEET_WORD[state]}.`}
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      onClick={() => { if (drag.current?.moved) { drag.current = null; return; } onChange(next); }}
      onKeyDown={(e) => { const to = sheetKey(state, e.key); if (to) { e.preventDefault(); if (to !== state) onChange(to); } }}
      onPointerDown={(e) => { drag.current = { y: e.clientY, id: e.pointerId, moved: false }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* jsdom */ } }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dy = e.clientY - d.y;
        if (Math.abs(dy) < 56) return; // one step per 56 px of drag
        const i = SHEET_STATES.indexOf(state);
        const to = SHEET_STATES[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)))]!;
        d.moved = true; d.y = e.clientY;
        if (to !== state) onChange(to);
      }}
      onPointerUp={() => { if (drag.current && !drag.current.moved) drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
    >
      <span className="servsheet__grip" aria-hidden="true" />
      <span className="servsheet__hint" aria-hidden="true">{SHEET_WORD[state]}</span>
    </button>
  );
}

/** The sheet's body on a phone (hidden at peek: out of the Tab order and the reading order); nothing extra elsewhere. */
function SheetBody({ phone, hidden, id, children }: { phone: boolean; hidden: boolean; id: string; children: ReactNode }) {
  return phone ? <div className="servsheet__body" id={id} hidden={hidden}>{children}</div> : <>{children}</>;
}
