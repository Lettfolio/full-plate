/**
 * Top-down restaurant renderer. Plain canvas 2D, no React.
 *
 * `render(game, opts)` draws a frame from the current GameState. The only memory the view keeps
 * is cosmetic: where each little person is *drawn* right now, so they can walk smoothly between
 * the positions the sim implies (queue → door → seat → door → away) instead of teleporting each
 * tick. Nothing here feeds back into the simulation.
 *
 * Layout (top → bottom): kitchen strip with stoves and the pass (ticket rail), dining room with
 * round tables (and a bar on the right when there's room), front wall with windows and a door, pavement with the queue.
 *
 * Round 8 (art pass): the same visual language as the hands-on kitchen — clean top-down with a 3/4 tilt, light from the
 * top-left, one warm outline weight, the shared character sprite (`@full-plate/handson/sprites`). Static art (floors,
 * walls, counters, tables and chairs, the shopfront) is painted once per resize into cached layers and blitted each
 * frame; only people, tickets, plates, flames, rings and the evening light are drawn per frame. Colours come from
 * `floorPalette.ts` (theme tokens read from the canvas on resize + art colours).
 */
import type { ContentPack, Customer, CustomerId, GameState, Staff, TableId } from "@full-plate/sim-core";
import { facingFrom, guestLook, type Look } from "@full-plate/handson/sprites";
import { LayerCache, layerKey } from "@full-plate/handson/layers";
import { formatPence } from "../lib/format";
import { MAX_CANVAS_DPR, passProfile } from "../lib/perfMeter";
import { weekdayIndex } from "../lib/calendar";
import { readFloorPalette, type FloorPalette } from "./floorPalette";
import { onThemeChange } from "../lib/theme";
import type { RoomLook } from "./decorArt";
import { art, C, D, loadDecorArt, motion, PLAIN, setFrame, setPalette } from "./frame";
import { aislePath, clamp, computeLayout, dist, layoutKey, lerp, type FloorDensity, type Layout, type Pt, type TableSlot } from "./layout";
import { L_PERSON_STAFF, SEATED, staffLook, type Floaty, type Sprite, type StaffSprite } from "./people";
import { pickTable } from "./interaction";
import { brandLook, canvasBrand, type CanvasBrand } from "./brand";
import { alpha, label, menu, moodFace, patienceColour, plate, radial, roundRect, setting, tableTop } from "./paint";
import { paintFloor, paintFurniture, paintLight, paintSettings } from "./scene";
import { breathe, drawBeats, idHash, lookAbout, sizzle, steam, stepUpDelay, type Beat } from "./juice";
import { PersonCache, StampCache } from "./stamps";

/*
 * Round 11 (pipeline): this file was 1,217 lines; it is now the coordinator (the class: frame order, people movement,
 * per-frame drawing). Geometry lives in layout.ts, the shared per-frame state in frame.ts, sprite records and staff
 * looks in people.ts, colour maths and drawing helpers in paint.ts, the static scene and its decor hooks in scene.ts,
 * hit-testing in interaction.ts. Everything this module exported before is still exported from here.
 */
export { loadDecorArt } from "./frame";
export { aislePath, computeLayout, type Layout } from "./layout";
export { CANVAS_MIN_PX, patienceColour } from "./paint";

/** Round 13 (A): at most this many "+£" / "Hmph!" notes in the air at once (a 4× rush can settle a dozen tables a second). */
export const MAX_FLOATIES = 16;

/** Things to ring with a pulsing halo (live incidents). `strong` ids pulse harder (hovered incident card). */
export interface Highlight {
  tableIds: TableId[];
  customerIds: CustomerId[];
  staffIds: string[];
  strong?: string[];
}

export interface RenderOptions {
  content: ContentPack;
  highlight?: Highlight;
  /** Round 15 (B): manager's-call markers — a "waited N min" pill over each table a comp is offered for, a pass pill. */
  calls?: { tables: { tableId: TableId; text: string }[]; pass?: string };
  /** Sim speed multiplier (0 = paused). Scales walking speed so people keep up at 4x. */
  speed: number;
  selected?: CustomerId | null;
  hoverTable?: TableId | null;
  /** performance.now() */
  now: number;
  /** Round 8: prefers-reduced-motion — no bob, sway, pulse or flicker. */
  reducedMotion?: boolean;
  /** Round 10: the Decorate tab's empty-room preview — no kitchen tickets, staff or "you're cooking" signs. */
  preview?: boolean;
  /** Round 10 review: the career player (staff id) wears the look they picked (sim-core `playerAvatar`), as on My shift. */
  playerLook?: { id: string; skin: string; hair: string };
  /** Round 12 (B): the house uniform; omitted = the page's brand (canvas/brand.ts), null = none. */
  brand?: CanvasBrand | null;
  /** Round 12 (E): named guests (regulars, the food blogger); the selected party's name shows as a tag over its table. */
  guestNames?: ReadonlyMap<CustomerId, string>;
  /**
   * Round 13 (A): "lite" thins the floor's small effects when the device can't keep up (Service's slow-frame watch,
   * lib/floorLoad.ts): one steam wisp instead of three, no sizzle, no steam on the pass, no breathing. Movement, the
   * paid coin and the five-star glow are unchanged. Omitted = "full".
   */
  juice?: "full" | "lite";
  /** Round 13 (B): "phone" lays the room out for an upright phone (layout.ts: two tables a row, bigger people). */
  density?: FloorDensity;
}

/** Round 15 (C): bumped when the page's theme flips; a view re-reads its palette at its next frame. */
let themeEpoch = 0;
onThemeChange(() => { themeEpoch++; });

export class RestaurantView {
  private ctx: CanvasRenderingContext2D;
  private layout: Layout | null = null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private sprites = new Map<string, Sprite>();
  private staffSprites = new Map<string, StaffSprite>();
  private floaties: Floaty[] = [];
  /** Round 12 (A): the paid beats and five-star glows in flight (juice.ts). */
  private beats: Beat[] = [];
  private prevStage = new Map<CustomerId, Customer["stage"]>();
  private servedAt = new Map<CustomerId, number>();
  private lastNow = 0;
  private firstFrame = true;
  private layers = new LayerCache();
  /** Round 8: pre-drawn people (one small blit each). Round 13 (A): ImageBitmaps, LRU, a per-frame build budget. */
  private people = new PersonCache();
  /** Round 13 (A): pre-drawn table tops, badges, ticket cards, name tags (stamps.ts). Cleared when the scene changes. */
  private stamps = new StampCache();
  /** Round 13 (A): the customers by id, built once a frame and shared by the passes. */
  private byId = new Map<CustomerId, Customer>();
  /** Round 13 (A): staff name-tag widths (measured once per name, not every frame). */
  private tagW = new Map<string, number>();
  /** Round 13 (A): 1 for full juice, 0 for lite (RenderOptions.juice), set per frame. */
  private dense = 1;
  private paletteVersion = 0;
  private name = "";
  /** The static-layer key, recomputed only when the layout, name or palette changes. */
  private key = "";
  private keyFor: Layout | null = null;
  private keyName = "";
  private keyPalette = -1;
  private keyDecor = "";
  /** Round 13 (B): the last frame's RenderOptions.density (pick() lays out the same room). */
  private density: FloorDensity | undefined;

  /** Round 15 (C): this view's own palette (the module-level C is set from it each frame, so two views can differ). */
  private palette: FloorPalette | null = null;
  private paletteEpoch = -1;

  /** `look: "light"`: the postcard's room, which keeps the light look whatever the theme (floorPalette.ts). */
  constructor(private canvas: HTMLCanvasElement, private look?: "light") {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D not available");
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1) {
    this.w = Math.max(320, Math.floor(cssW));
    this.h = Math.max(320, Math.floor(cssH));
    this.dpr = Math.min(MAX_CANVAS_DPR, Math.max(1, dpr)); // round 8: capped at 2 (Round 13: one named cap, perfMeter.ts)
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.layout = null;
    // Round 8: theme tokens, once per resize (Round 15: and when the theme flips, at the next frame)
    this.readPalette();
  }

  private readPalette() {
    this.palette = readFloorPalette(this.canvas, this.look);
    this.paletteEpoch = themeEpoch;
    setPalette(this.palette);
    this.paletteVersion++;
    this.stamps.clear(); this.tagW.clear();
  }

  /** Which seated party (if any) is under a point in CSS pixels. */
  pick(game: GameState, x: number, y: number): { tableId: TableId; customerId?: CustomerId } | null {
    return pickTable(game, this.ensureLayout(game), x, y);
  }

  /** Round 8: how many times the static layers were painted (tests: rebuilt on resize, not per frame). */
  get layerBuilds(): number { return this.layers.builds; }

  private ensureLayout(game: GameState): Layout {
    const key = layoutKey(game.tables, this.density);
    if (!this.layout || this.layout.tablesKey !== key || this.layout.w !== this.w || this.layout.h !== this.h) {
      this.layout = computeLayout(this.w, this.h, game.tables, this.density);
    }
    return this.layout;
  }

  render(game: GameState, opts: RenderOptions) {
    if (!this.palette || this.paletteEpoch !== themeEpoch) this.readPalette();
    else setPalette(this.palette);
    this.density = opts.density;
    const L = this.ensureLayout(game);
    const dt = this.firstFrame ? 0 : clamp((opts.now - this.lastNow) / 1000, 0, 0.1);
    this.lastNow = opts.now;
    const m = opts.reducedMotion ? 0 : 1;
    this.name = game.restaurantName;
    if (game.decor && !art) void loadDecorArt();
    setFrame(art && game.decor ? art.roomLook(opts.content, game) : (PLAIN as RoomLook), m);
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.dense = opts.juice === "lite" ? 0 : 1;
    this.people.frame();
    this.byId.clear();
    for (const c of game.customers) this.byId.set(c.id, c);

    this.updateSprites(game, L, dt, opts);

    if (this.keyFor !== L || this.keyName !== this.name || this.keyPalette !== this.paletteVersion || this.keyDecor !== D.key) {
      this.keyFor = L; this.keyName = this.name; this.keyPalette = this.paletteVersion; this.keyDecor = D.key;
      // Round 10: the decor (items and how worn they look) is part of the picture, so it is part of the key.
      this.key = layerKey(this.w, this.h, this.dpr, this.paletteVersion, `${L.tablesKey}|${this.name}|${D.key}`);
      this.stamps.clear(); // table tops and badges follow the layout and the decor
    }
    const key = this.key;
    // Round 13 (A): the per-pass profile (perfMeter.ts passProfile; off unless a playtest asks for it)
    const P = passProfile();
    let t0 = P ? (ctx.getImageData(0, 0, 1, 1), performance.now()) : 0;
    const pass = P ? (name: string) => { ctx.getImageData(0, 0, 1, 1); const t = performance.now(); P.ms[name] = (P.ms[name] ?? 0) + t - t0; t0 = t; } : undefined;
    pass?.("_flush"); // an empty pass: what one flush costs by itself (subtract it from each pass)
    // one cached, opaque scene layer: one full blit a frame and no clear (the blit is the costly part in software raster)
    this.layers.draw(ctx, "scene", key, this.w, this.h, this.dpr, (c) => { paintFloor(c, L); paintFurniture(c, L, this.name); paintSettings(c, L); });
    pass?.("scene");
    this.drawTableGlows(game, L, opts);
    this.beats = drawBeats(ctx, this.beats, opts.now, motion, "glow");
    pass?.("glows");
    if (!opts.preview) this.drawKitchen(game, L, opts);
    pass?.("kitchen");
    this.drawTables(game, L, opts);
    pass?.("tables");
    if (!opts.preview) this.drawStaff(game, L, opts, dt);
    pass?.("staff");
    this.drawPeople(game, L, opts);
    pass?.("people");
    this.drawLighting(game, L);
    if (D.key) art?.paintNote(ctx, L, D, C, opts.now, motion);
    pass?.("light");
    this.drawTableNumbers(game, L);
    this.drawQueueBadges(game, L);
    this.drawHighlights(game, L, opts);
    if (opts.calls) this.drawCallMarks(L, opts.calls);
    pass?.("overlay");
    this.beats = drawBeats(ctx, this.beats, opts.now, motion, "paid");
    this.drawGuestTag(game, L, opts);
    this.drawFloaties(opts.now);
    pass?.("beats");
    if (P) P.frames++;
    this.firstFrame = false;
  }

  // ───────── people movement ─────────

  private queueSpots(game: GameState, L: Layout): Map<string, Pt> {
    const spots = new Map<string, Pt>();
    const step = L.person * 2.3;
    const gap = L.person * 1.6;
    const lanes = [L.pavement.y + L.pavement.h * 0.38, L.pavement.y + L.pavement.h * 0.66];
    let x = L.door.x - L.person * 1.5;
    let lane = 0;
    const queue = game.customers.filter((c) => c.stage === "queue").sort((a, b) => a.arrivedTick - b.arrivedTick);
    for (const c of queue) {
      const need = c.partySize * step;
      if (x - need < L.person * 2) {
        if (lane === 1) break; // pavement full: the rest are counted in the "N waiting" badge, not drawn
        lane = 1; x = L.door.x - L.person * 1.5;
      }
      for (let m = 0; m < c.partySize; m++) {
        const px = Math.max(L.person * 1.5, x - m * step);
        spots.set(`${c.id}:${m}`, { x: px, y: (lanes[lane] ?? lanes[1]!) + (m % 2 ? 2 : -2) });
      }
      x -= need + gap;
    }
    return spots;
  }

  private updateSprites(game: GameState, L: Layout, dt: number, opts: RenderOptions) {
    // round 8: quicker than before: the aisle routes are ~30% longer than the old beelines, and a
    // party shouldn't still be walking in when its food lands
    const speed = (80 + L.person * 6) * 1.8 * Math.max(1, opts.speed);
    const moving = opts.speed > 0 ? dt : 0;
    const spots = this.queueSpots(game, L);
    const rank = new Map<string, number>();
    { let i = 0; for (const k of spots.keys()) rank.set(k, i++); }
    const alive = new Set<string>();
    const spawn: Pt = { x: -L.person * 4, y: L.pavement.y + L.pavement.h * 0.5 };

    for (const c of game.customers) {
      const prev = this.prevStage.get(c.id);
      if (prev !== c.stage) {
        if (c.stage === "eating") this.servedAt.set(c.id, opts.now);
        if (c.stage === "left" && prev && prev !== "left") this.onLeft(c, L, opts.now);
        this.prevStage.set(c.id, c.stage);
      }
      if (c.stage === "left") continue;
      const slot = c.tableId ? L.tables.get(c.tableId) : undefined;
      for (let m = 0; m < c.partySize; m++) {
        const key = `${c.id}:${m}`;
        alive.add(key);
        let target: Pt | undefined;
        if (c.stage === "queue") {
          target = spots.get(key);
          if (!target && !this.sprites.has(key)) { alive.add(key); continue; } // off-screen overflow
        }
        else if (slot) target = slot.seats[m % slot.seats.length];
        if (!target) target = L.doorIn;
        let s = this.sprites.get(key);
        if (!s) {
          const start = this.firstFrame || c.stage !== "queue" ? target : { x: spawn.x - m * L.person * 2.2, y: spawn.y };
          s = { key, customerId: c.id, segment: c.segment, member: m, x: start.x, y: start.y, path: [], target: null, leaving: false, walkedOut: false, phase: (m * 1.7 + c.arrivedTick) % 6.28, facing: "right" };
          this.sprites.set(key, s);
        }
        if (!s.target || s.target.x !== target.x || s.target.y !== target.y) {
          // Round 12 (A): a line stepping up moves front to back, a beat apart, rather than all at once.
          if (s.target && c.stage === "queue" && s.y > L.wallY && !s.path.length) s.wait = opts.now + stepUpDelay(rank.get(key) ?? 0, opts.speed, motion);
          s.target = target;
          const outside = s.y > L.wallY, goingOutside = target.y > L.wallY;
          // Round 8: indoors, guests walk to their seat along an aisle rather than through the tables.
          s.path = outside !== goingOutside
            ? outside ? [L.doorOut, L.doorIn, ...aislePath(L, L.doorIn, target)] : [...aislePath(L, s, L.doorIn), L.doorOut, target]
            : outside ? [target] : aislePath(L, s, target);
        }
      }
    }

    for (const s of this.sprites.values()) {
      if (!alive.has(s.key) && !s.leaving) {
        // gone from state (or stage "left"): walk out the door and off to the right
        const c = game.customers.find((x) => x.id === s.customerId);
        s.leaving = true;
        s.walkedOut = !!c?.walkedOut;
        const off = { x: this.w + L.person * 6, y: L.pavement.y + L.pavement.h * (0.5 + (s.member % 2) * 0.12) };
        s.path = s.y < L.wallY ? [...aislePath(L, s, L.doorIn), L.doorOut, off] : [off];
        if (!c) this.prevStage.delete(s.customerId);
      }
      // walk
      let budget = speed * moving * (s.leaving ? 1.3 : 1);
      if (s.wait !== undefined) { if (opts.now < s.wait && !s.leaving) budget = 0; else s.wait = undefined; }
      while (budget > 0 && s.path.length) {
        const p = s.path[0]!;
        const d = dist(s, p);
        if (d > 0.5) s.facing = facingFrom(p.x - s.x, p.y - s.y, s.facing);
        if (d <= budget) { s.x = p.x; s.y = p.y; budget -= d; s.path.shift(); }
        else { s.x += ((p.x - s.x) / d) * budget; s.y += ((p.y - s.y) / d) * budget; budget = 0; }
      }
      if (this.firstFrame && s.path.length && !s.leaving) { const p = s.path.at(-1)!; s.x = p.x; s.y = p.y; s.path = []; }
      if (!s.path.length && !s.leaving && s.y > L.wallY) s.facing = "right"; // queueing: facing the door
      if (s.leaving && !s.path.length) this.sprites.delete(s.key);
    }
    // bound memory for long sessions
    if (this.prevStage.size > 600) {
      const live = new Set(game.customers.map((c) => c.id));
      for (const id of this.prevStage.keys()) if (!live.has(id)) this.prevStage.delete(id);
      for (const id of this.servedAt.keys()) if (!live.has(id)) this.servedAt.delete(id);
    }
  }

  private onLeft(c: Customer, L: Layout, now: number) {
    const slot = c.tableId ? L.tables.get(c.tableId) : undefined;
    const at = slot ? { x: slot.x, y: slot.y - slot.r } : { x: L.door.x, y: L.pavement.y + 20 };
    // Round 12 (A): the till's beat (a coin off the table), and a warm glow where a party left five stars.
    if (!c.walkedOut && slot && this.beats.length < 24) {
      this.beats.push({ kind: "paid", x: slot.x, y: slot.y, r: slot.r, born: now });
      if ((c.rating ?? 0) >= 5) this.beats.push({ kind: "glow", x: slot.x, y: slot.y, r: slot.r + L.person * 1.6, born: now });
    }
    if (c.walkedOut) this.floaties.push({ ...at, text: "Hmph!", colour: C.tomatoDeep, born: now, life: 1600 });
    else if (c.spend > 0 || c.tip > 0) this.floaties.push({ ...at, text: formatPence(c.spend + c.tip, { signed: true }), colour: C.basilDeep, born: now + (motion ? 250 : 0), life: 1400 });
    else this.floaties.push({ ...at, text: "Thank you!", colour: C.amberDeep, born: now, life: 1400 });
  }

  // ───────── drawing ─────────

  /** Live kitchen: lit burners and pans, the ticket rail, plates under the heat lamps. */
  private drawKitchen(game: GameState, L: Layout, opts: RenderOptions) {
    const ctx = this.ctx;
    const working = new Set(game.tickets.filter((t) => t.ticksRemaining > 0 && t.chefId).map((t) => t.chefId));
    L.stoves.forEach((s, i) => {
      if (working.size <= i) return;
      for (const dx of [-10, 10]) {
        const flick = motion ? 0.75 + 0.25 * Math.sin(opts.now / 70 + i * 2 + dx) : 0.85;
        // Round 13 (A): the burner's glow is one pre-drawn gradient faded by the flicker (was a new gradient per burner a frame)
        ctx.globalAlpha = flick;
        this.stamps.draw(ctx, "flame", s.x + dx, s.y, 26, 26, 13, 13, this.dpr, (c) => { c.fillStyle = radial(c, 0, 0, 13, alpha(C.flame, 0.55), alpha(C.flame, 0)); c.fillRect(-13, -13, 26, 26); }, true);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = C.flame; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(s.x + dx, s.y, 7, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = C.flameCore; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x + dx, s.y, 7, 0, Math.PI * 2); ctx.stroke();
      }
      // a pan on the left burner
      ctx.fillStyle = C.shadow; ctx.beginPath(); ctx.arc(s.x - 8, s.y + 2, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#2f2c2a"; ctx.beginPath(); ctx.arc(s.x - 10, s.y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(s.x - 3, s.y - 1.5, 9, 3);
      ctx.fillStyle = [C.amber, C.tomato, "#7a4a2a", C.basil][i % 4]!; ctx.beginPath(); ctx.arc(s.x - 10, s.y, 5, 0, Math.PI * 2); ctx.fill();
      // Round 12 (A): a sizzle in the pan and steam off it
      if (this.dense) sizzle(ctx, s.x - 10, s.y, opts.now, motion, i);
      steam(ctx, s.x - 10, s.y - 6, opts.now, motion, 0.9, i, this.dense ? 3 : 1);
    });
    // Round 12 (A): no chef, but you're cooking — steam off the first hob while any ticket is on
    if (!working.size && game.tickets.some((t) => t.ticksRemaining > 0)) steam(ctx, L.stoves[0]!.x - 10, L.stoves[0]!.y - 4, opts.now, motion, 0.7, 9, this.dense ? 3 : 1);
    this.drawTickets(game, L, opts);
  }

  private drawTickets(game: GameState, L: Layout, opts: RenderOptions) {
    const ctx = this.ctx;
    const p = L.pass;
    const tableNo = new Map(game.tables.map((t, i) => [t.id, i + 1]));
    const byCustomer = new Map<CustomerId, typeof game.tickets>();
    for (const t of game.tickets) {
      const list = byCustomer.get(t.customerId) ?? [];
      list.push(t);
      byCustomer.set(t.customerId, list);
    }
    const groups = [...byCustomer.entries()].sort((a, b) => (a[1][0]?.createdTick ?? 0) - (b[1][0]?.createdTick ?? 0));
    const cw = 40, ch = 34, gap = 6; // round 5: 13 px table numbers need a bigger card
    const max = Math.max(1, Math.floor((p.w - 12) / (cw + gap)));
    // the rail itself: a steel bar with end brackets
    ctx.fillStyle = C.steelDeep; ctx.fillRect(p.x + 4, p.y - 42, p.w - 8, 3);
    ctx.fillStyle = C.steelTop; ctx.fillRect(p.x + 4, p.y - 42, p.w - 8, 1);
    groups.slice(0, max).forEach(([cid, tks], i) => {
      const x = p.x + 8 + i * (cw + gap);
      const y = p.y - 40;
      const age = game.tick - (tks[0]?.createdTick ?? game.tick);
      const head = age < 6 ? C.basil : age < 12 ? C.amber : C.red;
      const sway = Math.sin(opts.now / 600 + i) * 1.2 * motion;
      const c = this.byId.get(cid);
      const tn = c?.tableId ? tableNo.get(c.tableId) : undefined;
      const n = tks.length;
      let dots = "";
      for (const t of tks) dots += t.ticksRemaining <= 0 ? "1" : "0";
      // Round 13 (A): the card (with its pin) is a stamp per (table, age colour, dishes plated, sway step). Its label was
      // drawn under the sway's rotation every frame, which software raster does glyph by glyph as paths; now each tilt
      // is drawn once, as before, and blitted upright. The sway is quantised to 0.2° steps (under 0.1 px at the card's corner).
      const step = Math.round(sway / 0.2);
      this.stamps.draw(ctx, `tk|${tn ?? ""}|${head}|${dots}|${step}`, x + cw / 2, y, cw + 8, ch + 10, cw / 2 + 3, 4, this.dpr, (g) => {
        g.rotate((step * 0.2 * Math.PI) / 180);
        g.fillStyle = C.shadow; g.fillRect(-cw / 2 + 2, 2, cw, ch);
        g.fillStyle = C.paper; g.strokeStyle = alpha(C.inkSoft, 0.6); g.lineWidth = 1;
        g.fillRect(-cw / 2, 0, cw, ch);
        g.strokeRect(-cw / 2, 0, cw, ch);
        g.fillStyle = head; g.fillRect(-cw / 2, 0, cw, 5);
        label(g, tn ? `T${tn}` : "—", 0, 19, { align: "center", size: 13, weight: 800, colour: C.ink });
        // one dot per dish; filled when plated
        const dotW = Math.min(6, (cw - 6) / n);
        for (let j = 0; j < n; j++) {
          g.beginPath();
          g.arc(-((n - 1) * dotW) / 2 + j * dotW, 27, Math.max(1.6, dotW / 2 - 0.6), 0, Math.PI * 2);
          if (dots[j] === "1") { g.fillStyle = C.basil; g.fill(); }
          else { g.strokeStyle = C.inkFaint; g.lineWidth = 1; g.stroke(); }
        }
        // the pin (round, and the card turns about it, so the tilt doesn't move it)
        g.fillStyle = C.tomato; g.beginPath(); g.arc(0, 0, 2.5, 0, Math.PI * 2); g.fill();
      }, true);
      // plated food waiting under the heat lamps (a stamp per group of up to three plates)
      const ready = tks.filter((t) => t.ticksRemaining <= 0).length;
      const shown = Math.min(ready, 3);
      if (shown) this.stamps.draw(ctx, `pp|${shown}|${i % 3}`, x + 9, p.y + p.h * 0.42, 2 * 11 + 18, 18, 8, 8, this.dpr, (g) => {
        for (let j = 0; j < shown; j++) plate(g, j * 11, 0, 6, [C.tomato, C.amber, "#7a4a2a"][(j + i) % 3]!);
      }, true);
      // Round 12 (A): food on the pass steams under the lamps while the rest of the ticket cooks
      if (ready > 0 && this.dense) steam(ctx, x + 9 + (Math.min(ready, 3) - 1) * 5.5, p.y + p.h * 0.42 - 4, opts.now, motion, ready < tks.length ? 0.8 : 0.5, i + 5);
    });
    if (groups.length > max) label(ctx, `+${groups.length - max}`, p.x + p.w - 6, p.y - 18, { align: "right", size: 14, weight: 800, colour: C.tomatoDeep });
    if (!groups.length) label(ctx, "no tickets", p.x + 10, p.y - 18, { size: 13, colour: C.inkFaint, weight: 700 });
  }

  /** Under the furniture: each occupied table's mood halo, the selected table's floor glow and the hover ring. */
  private drawTableGlows(game: GameState, L: Layout, opts: RenderOptions) {
    const ctx = this.ctx;
    const byId = this.byId;
    for (const t of game.tables) {
      const s = L.tables.get(t.id);
      if (!s) continue;
      const c = t.occupiedBy ? byId.get(t.occupiedBy) : undefined;
      if (c) {
        // a band round the table, under the guests: their mood at a glance
        const col = c.stage === "eating" ? C.basil : c.stage === "paying" ? C.gold : patienceColour(c.patience);
        ctx.strokeStyle = alpha(col, opts.selected === c.id ? 0.42 : 0.26); ctx.lineWidth = L.person * 2.4;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r + L.person * 1.3, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }

  /**
   * Live tables: occupied tops (so far-side guests sit behind them), seated guests, what's on the table, rings.
   * Round 13 (A): an empty table's place settings are in the cached scene (scene.ts paintSettings); a table with anything
   * else on it is one pre-drawn stamp — top plus menus, plates or the dirty crockery — that covers them. Same drawing,
   * same order (the patience ring and the contents don't overlap, so the ring is drawn after the stamp).
   */
  private drawTables(game: GameState, L: Layout, opts: RenderOptions) {
    const ctx = this.ctx;
    const byId = this.byId;
    const box = (s: TableSlot) => 2 * s.r + 18;
    game.tables.forEach((t) => {
      const s = L.tables.get(t.id);
      if (!s) return;
      const c = t.occupiedBy ? byId.get(t.occupiedBy) : undefined;
      // Round 10: on a fitting night the fitters' tables are under dust sheets (over the scene's top and settings).
      if (!c && D.closed.includes(t.id)) { art?.paintDustSheet(ctx, s, L.person); return; }
      const waiting = c && (c.stage === "seated" || c.stage === "ordered");
      if (opts.hoverTable === t.id && c) {
        ctx.strokeStyle = alpha(C.paper, 0.9); ctx.lineWidth = 2.5; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r + L.person * 3, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      if (c && opts.selected === c.id) this.drawSelection(s, L, opts.now);
      // guests seated on the far side sit behind the table top
      const seated = c ? this.seatedSprites(c, s) : [];
      for (const sp of seated) if (sp.y < s.y - 1) this.drawGuest(sp, L, c!);
      const B = box(s), half = B / 2;
      if (c) {
        const n = c.partySize, stage = c.stage;
        this.stamps.draw(ctx, `tb|${t.id}|${stage}|${n}|${D.key}`, s.x, s.y, B, B, half, half, this.dpr, (g) => {
          tableTop(g, 0, 0, s.r, s.id);
          s.seats.slice(0, n).forEach((seat, k) => {
            const px = lerp(0, seat.x - s.x, 0.52), py = lerp(0, seat.y - s.y, 0.52);
            if (stage === "seated") menu(g, px, py, seat.a, s.r);
            else if (stage === "eating" || stage === "ordered") plate(g, px, py, Math.max(3.5, s.r * 0.2), stage === "eating" ? [C.tomato, C.basil, C.amber, "#7a4a2a"][(n + k) % 4]! : undefined);
          });
        }, true);
      } else if (t.dirtyTicks > 0) {
        // clipped to the top, so the top's shadow (already in the scene under it) isn't laid down twice
        const cloth = !!D.key && (D.items.tables === "table_gingham" || D.items.tables === "table_linen");
        this.stamps.draw(ctx, `tb|${t.id}|dirty|${Math.min(3, t.seats)}|${D.key}`, s.x, s.y, B, B, half, half, this.dpr, (g) => {
          g.beginPath(); g.arc(0, 0.75, s.r + (cloth ? 2 : 0) + 1, 0, Math.PI * 2); g.clip();
          tableTop(g, 0, 0, s.r, s.id);
          for (let k = 0; k < Math.min(3, t.seats); k++) {
            const a = k * 2.1;
            const px = Math.cos(a) * s.r * 0.45, py = Math.sin(a) * s.r * 0.45;
            g.fillStyle = "rgba(0,0,0,0.12)"; g.beginPath(); g.arc(px + 1, py + 1.5, s.r * 0.22, 0, Math.PI * 2); g.fill();
            g.fillStyle = "#ece6da"; g.beginPath(); g.arc(px, py, s.r * 0.22, 0, Math.PI * 2); g.fill();
            g.fillStyle = "#a8875c"; g.beginPath(); g.arc(px + 1, py, 1.5, 0, Math.PI * 2); g.fill();
          }
        }, true);
      }
      if (waiting) {
        ctx.strokeStyle = "rgba(43,38,34,0.14)"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r + L.person * 2.6 - 2, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = patienceColour(c.patience); ctx.lineWidth = 4; ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r + L.person * 2.6 - 2, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * clamp(c.patience, 0, 100)) / 100);
        ctx.stroke(); ctx.lineCap = "butt";
      }
      if (c?.stage === "paying") {
        const bob = Math.sin(opts.now / 250) * 1.2 * motion;
        const R = Math.max(6, s.r * 0.32);
        ctx.fillStyle = C.shadow; ctx.beginPath(); ctx.arc(s.x + 1.5, s.y + 2 + bob, R, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = C.gold; ctx.strokeStyle = C.goldEdge; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(s.x, s.y + bob, R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        label(ctx, "£", s.x, s.y + 4 + bob, { align: "center", size: Math.max(13, s.r * 0.4), weight: 900, colour: C.amberDeep });
      }
      for (const sp of seated) if (sp.y >= s.y - 1) this.drawGuest(sp, L, c!);
      if (waiting) {
        // Round 13 (A): the mood face is one of three stamps per table size
        const rr = Math.max(6, Math.min(9, s.r * 0.3));
        const mood = c.patience > 60 ? 100 : c.patience > 30 ? 50 : 0;
        this.stamps.draw(ctx, `mood|${mood}|${rr}`, s.x, s.y + s.r * 0.7, 2 * rr + 6, 2 * rr + 6, rr + 3, rr + 3, this.dpr, (g) => moodFace(g, 0, 0, rr, mood), true);
      }
    });
  }

  /** Round 12 (E): the tapped party's name ("Priya Nair") in an ink pill above its table, when it is a named guest. */
  private drawGuestTag(game: GameState, L: Layout, opts: RenderOptions) {
    const name = opts.selected ? opts.guestNames?.get(opts.selected) : undefined;
    const c = name ? game.customers.find((x) => x.id === opts.selected) : undefined;
    const s = c?.tableId ? L.tables.get(c.tableId) : undefined;
    if (!name || !s) return;
    const ctx = this.ctx;
    ctx.font = "800 14px Nunito, system-ui, sans-serif";
    const w = ctx.measureText(name).width + 18;
    const x = Math.max(4, Math.min(this.w - w - 4, s.x - w / 2)), y = Math.max(4, s.y - s.r - L.person * 3.2 - 30);
    ctx.fillStyle = alpha(C.ink, 0.9);
    roundRect(ctx, x, y, w, 24, 12); ctx.fill();
    label(ctx, name, x + w / 2, y + 17, { align: "center", size: 14, weight: 800, colour: C.paper });
  }

  /** Round 8: the selected table — a gold ring with four corner brackets, turning slowly (still under reduced motion). */
  private drawSelection(s: TableSlot, L: Layout, now: number) {
    const ctx = this.ctx;
    const R = s.r + L.person * 3.2;
    const spin = motion ? now / 2400 : 0;
    ctx.strokeStyle = alpha(C.gold, 0.9); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(s.x, s.y, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = C.outline; ctx.lineWidth = 6; ctx.lineCap = "round";
    for (let k = 0; k < 4; k++) { const a = spin + k * Math.PI / 2 + Math.PI / 4; ctx.beginPath(); ctx.arc(s.x, s.y, R + 2, a - 0.32, a + 0.32); ctx.stroke(); }
    ctx.strokeStyle = C.gold; ctx.lineWidth = 3.5;
    for (let k = 0; k < 4; k++) { const a = spin + k * Math.PI / 2 + Math.PI / 4; ctx.beginPath(); ctx.arc(s.x, s.y, R + 2, a - 0.3, a + 0.3); ctx.stroke(); }
    ctx.lineCap = "butt";
  }

  /** The party's sprites that are sitting down (arrived at their seat, not walking). */
  private seatedSprites(c: Customer, s: TableSlot): Sprite[] {
    if (!SEATED.has(c.stage)) return [];
    const out: Sprite[] = [];
    for (let m = 0; m < c.partySize; m++) {
      const sp = this.sprites.get(`${c.id}:${m}`);
      if (sp && !sp.leaving && !sp.path.length) {
        const seat = s.seats[m % s.seats.length]!;
        if (Math.abs(sp.x - seat.x) < 1 && Math.abs(sp.y - seat.y) < 1) { sp.facing = facingFrom(s.x - seat.x, s.y - seat.y, sp.facing); out.push(sp); }
      }
    }
    return out;
  }

  private drawGuest(s: Sprite, L: Layout, c: Customer | undefined, walking = false, now = 0) {
    const look = this.lookOf(s);
    const seated = !walking && !!c && SEATED.has(c.stage) && !s.leaving;
    this.people.draw(this.ctx, s.x, s.y - (seated ? L.person * 0.25 : 0), L.person, look, {
      facing: s.facing, seated, moving: walking && !!motion, phase: walking ? now / 90 + s.phase : 0, outline: C.outline, shadow: C.shadow,
    }, this.dpr);
  }

  private lookOf(s: Sprite): Look {
    const kid = /famil/i.test(s.segment) && s.member >= 2;
    return guestLook(s.segment, s.key, kid, C);
  }

  /**
   * Round 5 review: table numbers drawn after the guests and staff (they used to sit under the guest sprites, so a
   * full room hid most of them), with a paper ring so they read on top of a hat. Round 8: on the rim at the top centre,
   * between the seats.
   */
  private drawTableNumbers(game: GameState, L: Layout) {
    const ctx = this.ctx;
    game.tables.forEach((t, i) => {
      const s = L.tables.get(t.id);
      if (!s) return;
      // Round 13 (A): each badge (shadow, paper ring, ink disc, number) is a stamp, two per table (free / taken)
      const on = !!t.occupiedBy;
      this.stamps.draw(ctx, `no|${i + 1}|${on ? 1 : 0}`, s.x, s.y - s.r * 0.62, 30, 30, 14, 14, this.dpr, (g) => {
        g.fillStyle = C.shadow; g.beginPath(); g.arc(1, 1.5, 12, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.paper;
        g.beginPath(); g.arc(0, 0, 12, 0, Math.PI * 2); g.fill();
        g.fillStyle = on ? C.ink : alpha(C.ink, 0.55);
        g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
        label(g, String(i + 1), 0, 4.5, { align: "center", size: 13, weight: 900, colour: C.paper });
      }, true);
    });
  }

  private drawPeople(game: GameState, L: Layout, opts: RenderOptions) {
    const ctx = this.ctx;
    const families = this.byId;
    const sprites = [...this.sprites.values()].sort((a, b) => a.y - b.y);
    const edge = L.person * 3;
    for (const s of sprites) {
      if (s.x < -edge || s.x > this.w + edge) continue; // Round 13 (A): off the canvas (arriving, or gone up the street)
      const c = families.get(s.customerId);
      const slot = c?.tableId ? L.tables.get(c.tableId) : undefined;
      if (c && slot && SEATED.has(c.stage) && !s.leaving && !s.path.length) {
        const seat = slot.seats[s.member % slot.seats.length]!;
        if (Math.abs(s.x - seat.x) < 1 && Math.abs(s.y - seat.y) < 1) continue; // drawn with their table
      }
      const walking = s.path.length > 0 && opts.speed > 0;
      ctx.globalAlpha = s.leaving && s.walkedOut ? 0.85 : 1;
      this.drawGuest(s, L, c, walking, opts.now);
      ctx.globalAlpha = 1;
      const r = L.person;
      // walkout: little storm cloud above the lead member
      if (s.leaving && s.walkedOut && s.member === 0) {
        ctx.fillStyle = "#7d7f86";
        for (const [dx, dy, rr] of [[-4, 0, 4], [0, -2, 5], [4, 0, 4]] as const) { ctx.beginPath(); ctx.arc(s.x + dx, s.y - r * 2.2 + dy, rr, 0, Math.PI * 2); ctx.fill(); }
      }
      // queue patience pip on the lead member
      if (c && c.stage === "queue" && s.member === 0 && !walking) {
        ctx.fillStyle = patienceColour(c.patience); ctx.strokeStyle = C.paper; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(s.x, s.y - r * 2.1, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
  }

  /** Round 8: evening comes in from 18:00 — the street darkens, lamps and windows glow (one cached light layer). */
  private drawLighting(game: GameState, L: Layout) {
    const dusk = clamp((game.tick - 72) / 36, 0, 1);
    if (dusk <= 0) return;
    const ctx = this.ctx;
    ctx.fillStyle = alpha(C.night, 0.34 * dusk); ctx.fillRect(0, L.wallY + 5, L.w, L.h - L.wallY - 5);
    ctx.fillStyle = alpha(C.night, 0.16 * dusk); ctx.fillRect(0, 0, L.w, L.wallY + 5);
    // lamp pools drawn directly (a handful of gradients is cheaper than another full-canvas blit)
    ctx.save();
    ctx.globalAlpha = dusk;
    ctx.globalCompositeOperation = "lighter";
    paintLight(ctx, L);
    ctx.restore();
  }

  /** Pulsing tomato rings around an incident's table / waiting party / staff member. */
  private drawHighlights(game: GameState, L: Layout, opts: RenderOptions) {
    const h = opts.highlight;
    if (!h || (!h.tableIds.length && !h.customerIds.length && !h.staffIds.length)) return;
    const ctx = this.ctx;
    const t = motion ? (Math.sin(opts.now / 220) + 1) / 2 : 0.6; // 0..1
    const ring = (x: number, y: number, r: number, id: string) => {
      const strong = h.strong?.includes(id);
      ctx.save();
      ctx.strokeStyle = C.tomato;
      ctx.globalAlpha = 0.45 + 0.5 * t;
      ctx.lineWidth = strong ? 5 : 3.5;
      ctx.beginPath(); ctx.arc(x, y, r + t * (strong ? 7 : 4), 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 0.18 * (1 - t);
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(x, y, r + 8 + t * 10, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      // a "!" badge so it reads without colour too
      ctx.fillStyle = C.tomatoDeep;
      ctx.beginPath(); ctx.arc(x + r * 0.75, y - r * 0.75, 8, 0, Math.PI * 2); ctx.fill();
      label(ctx, "!", x + r * 0.75, y - r * 0.75 + 5, { align: "center", size: 14, weight: 900, colour: C.paper });
    };
    for (const id of new Set(h.tableIds)) {
      const s = L.tables.get(id);
      if (s) ring(s.x, s.y, s.r + L.person * 2.8, id);
    }
    for (const id of new Set(h.customerIds)) {
      const sp = this.sprites.get(`${id}:0`);
      if (sp) ring(sp.x, sp.y, L.person * 2, id);
    }
    for (const id of new Set(h.staffIds)) {
      const sp = this.staffSprites.get(id);
      if (sp) ring(sp.x, sp.y, 16, id);
    }
  }

  /** Round 15 (B): why a call is on offer, on the floor (static: no motion, so reduced motion needs nothing). */
  private drawCallMarks(L: Layout, marks: NonNullable<RenderOptions["calls"]>) {
    const ctx = this.ctx;
    const pill = (text: string, cx: number, y: number) => {
      ctx.font = "800 13px Nunito, system-ui, sans-serif";
      const w = ctx.measureText(text).width + 14;
      const x = clamp(cx - w / 2, 4, L.w - w - 4);
      ctx.fillStyle = C.amber;
      roundRect(ctx, x, y, w, 20, 9); ctx.fill();
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.stroke();
      label(ctx, text, x + 7, y + 14.5, { size: 13, weight: 800, colour: C.ink });
    };
    for (const m of marks.tables) {
      const t = L.tables.get(m.tableId);
      if (t) pill(m.text, t.x, t.y + t.r + L.person * 1.2);
    }
    if (marks.pass) pill(marks.pass, L.pass.x + L.pass.w / 2, L.pass.y + L.pass.h + 4);
  }

  private drawQueueBadges(game: GameState, L: Layout) {
    const queue = game.customers.filter((c) => c.stage === "queue");
    if (!queue.length) return;
    const people = queue.reduce((a, c) => a + c.partySize, 0);
    const text = `${people} waiting`;
    const ctx = this.ctx;
    ctx.font = "800 13px Nunito, system-ui, sans-serif";
    const w = ctx.measureText(text).width + 14;
    const x = 8, y = L.pavement.y + 10;
    ctx.fillStyle = alpha(C.ink, 0.82);
    roundRect(ctx, x, y, w, 20, 9); ctx.fill();
    label(ctx, text, x + 7, y + 14.5, { size: 13, weight: 800, colour: C.paper });
  }

  private drawStaff(game: GameState, L: Layout, opts: RenderOptions, dt: number) {
    const ctx = this.ctx;
    const shift = weekdayIndex(game.day);
    // Round 15 (B): a manager's call sends someone home (gone from `out`) or calls them in (here once `here`).
    const onShift = game.staff.filter((s) => (s.shiftCall?.day === game.day ? s.shiftCall.out === undefined && (s.shiftCall.here === true || (s.shiftCall.in === undefined && !!s.rota[shift])) : s.rota[shift]));
    const chefs = onShift.filter((s) => s.role === "chef");
    const front = onShift.filter((s) => s.role !== "chef");
    const live = new Set(onShift.map((s) => s.id));
    for (const id of this.staffSprites.keys()) if (!live.has(id)) this.staffSprites.delete(id);

    // chefs stand at stoves and step to the pass when one of their tickets is plated
    chefs.forEach((s, i) => {
      const stove = L.stoves[i % L.stoves.length]!;
      const busy = game.tickets.some((t) => t.chefId === s.id && t.ticksRemaining > 0);
      const plated = game.tickets.some((t) => t.chefId === s.id && t.ticksRemaining <= 0);
      const home = { x: stove.x + (i >= L.stoves.length ? 14 : 0), y: stove.y + 32 };
      const target = plated && !busy ? { x: clamp(stove.x, L.pass.x + 20, L.pass.x + L.pass.w - 20), y: L.pass.y - 8 } : home;
      const sp = this.moveStaff(s.id, target, dt, opts, L, home, undefined, false);
      const h = idHash(s.id);
      // Round 12 (A): a chef with nothing on looks round the kitchen (and everyone breathes)
      if (!sp.moving) sp.facing = sp.y > home.y + 4 ? "down" : busy ? "up" : lookAbout(opts.now, motion, h, "up");
      const stir = busy && motion ? Math.sin(opts.now / 140 + i) * 1.5 : 0;
      this.drawStaffMarker(s, sp.x + stir, sp.y + (sp.moving ? 0 : breathe(opts.now, motion * this.dense, h)), sp, opts, false, false, true);
    });

    // front of house: serve tables that need someone (paying > needs order > food just ready)
    const passPoint = (i: number) => ({ x: L.pass.x + L.pass.w * (0.55 + 0.12 * i), y: L.kitchen.h + 16 });
    const needs: { tableId: TableId; pri: number; viaPass: boolean; plates?: number }[] = [];
    for (const c of game.customers) {
      if (!c.tableId) continue;
      if (c.stage === "paying") needs.push({ tableId: c.tableId, pri: 0, viaPass: false });
      else if (c.stage === "seated") needs.push({ tableId: c.tableId, pri: 1, viaPass: false });
      else if (c.stage === "eating" && opts.now - (this.servedAt.get(c.id) ?? -1e9) < 2500 / Math.max(1, opts.speed)) needs.push({ tableId: c.tableId, pri: 2, viaPass: true, plates: Math.max(1, Math.min(3, c.order.length || c.partySize)) });
    }
    needs.sort((a, b) => a.pri - b.pri);
    const taken = new Set<string>();
    front.forEach((s, i) => {
      const sp = this.staffSprites.get(s.id);
      // keep the current job if it is still needed
      let job = sp?.task ? needs.find((n) => n.tableId === sp.task && !taken.has(n.tableId)) : undefined;
      if (!job || (sp && opts.now > sp.until && !sp.path.length)) job = needs.find((n) => !taken.has(n.tableId)) ?? job;
      if (job) taken.add(job.tableId);
      const slot = job ? L.tables.get(job.tableId) : undefined;
      const idle = passPoint(i);
      const stand = slot ? { x: slot.x + (slot.x > L.w / 2 ? -1 : 1) * (slot.r + L.person * 3.2), y: slot.y + slot.r * 0.4 } : idle;
      const m = this.moveStaff(s.id, stand, dt, opts, L, idle, job?.viaPass ? passPoint(i) : undefined, true);
      m.task = job?.tableId;
      if (job && m.until < opts.now) m.until = opts.now + 1600 / Math.max(1, opts.speed);
      if (!m.moving && slot) m.facing = facingFrom(slot.x - m.x, slot.y - m.y, m.facing);
      else if (!m.moving) m.facing = lookAbout(opts.now, motion, idHash(s.id), "down"); // R12-A: idle at the pass, looking about
      const carrying = !!job?.viaPass && !!m.via && !m.path.includes(m.via);
      this.drawStaffMarker(s, m.x, m.y + (m.moving ? 0 : breathe(opts.now, motion * this.dense, idHash(s.id))), m, opts, carrying, job?.pri === 0, false, job?.plates ?? 1);
    });
    // nobody front-of-house: a little sign on the pass
    if (!front.length) label(ctx, "No server: you’re serving!", L.pass.x + L.pass.w + 12, L.kitchen.h + 20, { size: 14, weight: 800, colour: C.tomatoDeep, stroke: C.paper });
    if (!chefs.length) label(ctx, "No chef: you’re cooking!", L.stoves[0]!.x - 20, 64, { size: 14, weight: 900, colour: C.tomatoDeep, stroke: C.paper });
  }

  private moveStaff(id: string, target: Pt, dt: number, opts: RenderOptions, L: Layout, start: Pt, via: Pt | undefined, aisles: boolean): StaffSprite {
    let s = this.staffSprites.get(id);
    if (!s) { s = { id, x: start.x, y: start.y, path: [], target: null, until: 0, facing: "down", moving: false }; this.staffSprites.set(id, s); }
    if (!s.target || s.target.x !== target.x || s.target.y !== target.y) {
      s.target = target;
      // Round 8: front-of-house walks the aisles (via the pass for food), so their routes read
      if (via && dist(s, via) > 4) { s.via = via; s.path = [...(aisles ? aislePath(L, s, via) : [via]), ...(aisles ? aislePath(L, via, target) : [target])]; }
      else { s.via = undefined; s.path = aisles ? aislePath(L, s, target) : [target]; }
    }
    let budget = (110 + L.person * 8) * Math.max(1, opts.speed) * (opts.speed > 0 ? dt : 0);
    s.moving = false;
    while (budget > 0 && s.path.length) {
      const p = s.path[0]!;
      const d = dist(s, p);
      if (d > 0.5) { s.facing = facingFrom(p.x - s.x, p.y - s.y, s.facing); s.moving = true; }
      if (d <= budget) { s.x = p.x; s.y = p.y; budget -= d; s.path.shift(); }
      else { s.x += ((p.x - s.x) / d) * budget; s.y += ((p.y - s.y) / d) * budget; budget = 0; }
    }
    return s;
  }

  private drawStaffMarker(s: Staff, x: number, y: number, sp: StaffSprite, opts: RenderOptions, carrying: boolean, bill = false, tagBeside = false, plates = 1) {
    const ctx = this.ctx;
    const r = clamp(L_PERSON_STAFF * (this.layout?.person ?? 8), 7, 11);
    const look = brandLook(staffLook(s, opts.playerLook?.id === s.id ? opts.playerLook : undefined), s.role, opts.brand === undefined ? canvasBrand() : opts.brand);
    const walking = sp.moving && !!motion;
    const hy = this.people.draw(ctx, x, y, r, look, { facing: sp.facing, moving: walking, phase: walking ? opts.now / 85 : 0, carrying: carrying || bill, outline: C.outline, shadow: C.shadow }, this.dpr);
    if (carrying || bill) {
      const fx = sp.facing === "left" ? -1 : sp.facing === "right" ? 1 : 0;
      const ix = x + fx * r * 1.05, iy = sp.facing === "up" ? hy - r * 0.4 : hy;
      // Round 12 (A): a server carries the party's plates (up to three: one in hand, two up the arm)
      if (carrying) for (let k = Math.min(3, plates) - 1; k >= 0; k--) plate(ctx, ix + (sp.facing === "left" ? -1 : 1) * k * r * 0.5, iy - k * r * 0.35, r * 0.62, [C.tomato, C.basil, C.amber][k]!);
      else { ctx.fillStyle = C.paper; ctx.strokeStyle = C.outline; ctx.lineWidth = 1; ctx.fillRect(ix - 3.5, iy - 4.5, 7, 9); ctx.strokeRect(ix - 3.5, iy - 4.5, 7, 9); ctx.fillStyle = C.gold; ctx.fillRect(ix - 2, iy - 2, 4, 1.5); }
    }
    const first = s.name.split(" ")[0] ?? s.name;
    // Round 13 (A): the tag is measured once per name and drawn once as a stamp (it was measured and drawn every frame)
    let w = this.tagW.get(first);
    if (w === undefined) { ctx.font = "800 13px Nunito, system-ui, sans-serif"; w = ctx.measureText(first).width + 10; this.tagW.set(first, w); }
    // chefs in the narrow kitchen wear their tag beside them, clear of the ticket rail below
    const tx = tagBeside ? x + r * 1.3 + w / 2 : x, ty = tagBeside ? y - 8 : y + r * 1.25 + 2;
    const tw = w;
    this.stamps.draw(ctx, `tag|${first}|${tw}`, tx, ty, tw + 4, 20, tw / 2 + 1, 1, this.dpr, (g) => {
      g.fillStyle = C.shadow; roundRect(g, -tw / 2 + 1, 1.5, tw, 16, 8); g.fill();
      g.fillStyle = alpha(C.paper, 0.95);
      roundRect(g, -tw / 2, 0, tw, 16, 8); g.fill();
      label(g, first, 0, 12.5, { align: "center", size: 13, weight: 800, colour: C.ink });
    });
  }

  private drawFloaties(now: number) {
    const ctx = this.ctx;
    this.floaties = this.floaties.filter((f) => now - f.born < f.life);
    if (this.floaties.length > MAX_FLOATIES) this.floaties.splice(0, this.floaties.length - MAX_FLOATIES); // Round 13 (A): a cap (oldest go first)
    for (const f of this.floaties) {
      if (now < f.born) continue; // R12-A: the "+£" waits for the coin
      const t = (now - f.born) / f.life;
      ctx.globalAlpha = 1 - t * t;
      label(ctx, f.text, f.x, f.y - 6 - t * 28 * (motion || 0.3), { align: "center", size: 14, weight: 900, colour: f.colour, stroke: C.paper });
    }
    ctx.globalAlpha = 1;
  }
}
