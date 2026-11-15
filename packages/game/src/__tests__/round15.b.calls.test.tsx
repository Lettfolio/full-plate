/**
 * Round 15 (B): manager's calls during service — the panel, the one prompt (1×/2× only, never over a problem card,
 * "Not now"), the phone's peek → half, the tablet's prompt card, a career watch (no calls), the saves, and live co-op
 * (the host's calls reach the guest as state; a guest can't send one).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Command, GameState } from "@full-plate/sim-core";
import { applyCommand, callOffers, content, newGame, runStrategyDay, STRATEGIES, tick, topCall } from "../sim";
import { initialAppState, type AppState } from "../state/gameReducer";
import { resetSettingsCache, setSettings } from "../lib/settings";
import { PHONE_ANY_QUERY, PHONE_QUERY } from "../lib/layout";
import { Service } from "../screens/Service";
import { callButton, callCommand, callMarks, callPrompt } from "../screens/ServiceCalls";
import { encodeSave } from "../state/save";
import { checkedDecode } from "../state/saveCheck";
import { initialMeta } from "../state/paths";
import { checkResult, decodeBase, decodeFloor, encodeBase, encodeFloor } from "../lib/coop/realtime";
import { hostCallNote } from "../screens/CoopLive";

const noop = () => {};
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
function mockMedia(match: (q: string) => boolean) {
  const mm = vi.fn((q: string) => ({ matches: match(q), media: q, addEventListener: noop, removeEventListener: noop }));
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: mm });
}
const upright = () => mockMedia((q) => q === PHONE_QUERY || q === PHONE_ANY_QUERY);
afterEach(() => { cleanup(); delete (window as { matchMedia?: unknown }).matchMedia; });
beforeAll(async () => { await Promise.all([import("../canvas/RestaurantView"), import("../lib/regulars"), import("../lib/floorCamera")]); });
beforeEach(() => { localStorage.clear(); resetSettingsCache(); setSettings({ defaultSpeed: 1, speedPicked: true }); });

/** A typical owner's night, ticked until `want` holds (a comp on offer, by default). Cached per call site. */
function night(want: (g: GameState) => boolean = (g) => topCall(content, g)?.kind === "comp", days = 6): GameState {
  for (const seed of [9, 4, 21, 3]) {
    let s = newGame(content, { type: "NEW_GAME", seed, districtId: content.districts[seed % content.districts.length]!.id, restaurantName: "Call Kitchen", difficulty: "normal" });
    for (let d = 0; d < days && s.phase !== "gameover"; d++) s = runStrategyDay(content, s, STRATEGIES.typical);
    if (s.phase !== "planning") continue;
    s = applyCommand(content, s, { type: "START_SERVICE" }).state;
    for (let i = 0; i < 120 && s.phase === "service"; i++) { if (want(s)) return s; s = tick(content, s).state; }
  }
  throw new Error("no such night");
}
let cached: GameState | undefined;
const compNight = () => (cached ??= night());
const appOf = (game: GameState): AppState => ({ ...initialAppState, game });

describe("the calls panel and the one prompt (R15-B)", () => {
  it("phone: the peek shows the cause; a tap opens the half sheet on its row, whose button shows the cost and sends the call", () => {
    upright();
    const g = compNight();
    const top = topCall(content, g)!;
    const sent: Command[] = [];
    render(<Service game={g} app={appOf(g)} send={(c) => sent.push(c)} runTicks={noop} onSkip={noop} onJumpIn={noop} />);
    const peek = document.querySelector<HTMLButtonElement>("[data-call-prompt]")!;
    expect(peek.textContent).toContain(top.cause);
    fireEvent.click(peek);
    expect(document.querySelector(".service__side")!.getAttribute("data-sheet")).toBe("half");
    const row = document.querySelector(`[data-call="${top.kind}:${top.ref}"]`)!;
    const btn = within(row as HTMLElement).getByRole("button");
    expect(btn.textContent).toBe(callButton(top));
    expect(btn.textContent).toMatch(/£/);
    fireEvent.click(btn);
    expect(sent).toEqual([callCommand(top)]);
  });

  it("phone: the staff calls unfold in the sheet, one row a person with what it saves or costs", () => {
    upright();
    const g = night((x) => x.tick > 12 && callOffers(content, x).some((o) => (o.kind === "home" || o.kind === "callin") && !o.cause), 25);
    render(<Service game={g} app={appOf(g)} send={noop} runTicks={noop} onSkip={noop} />);
    const toggle = document.querySelector<HTMLButtonElement>(".callstaff__toggle")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const staffOffers = callOffers(content, g).filter((o) => o.kind === "home" || o.kind === "callin");
    expect(document.querySelectorAll(".callstaff .callrow").length + document.querySelectorAll('.calllist[aria-label="Calls the floor is asking for"] [data-call^="home"], .calllist[aria-label="Calls the floor is asking for"] [data-call^="callin"]').length).toBe(staffOffers.length);
  });

  it("never at 4× (the panel still has the calls), and never over a problem card", () => {
    const g = compNight();
    expect(callPrompt(g, 1, false, new Set())).not.toBeNull();
    expect(callPrompt(g, 4, false, new Set())).toBeNull();
    expect(callPrompt(g, 1, true, new Set())).toBeNull();
    setSettings({ defaultSpeed: 4, speedPicked: true });
    render(<Service game={g} app={appOf(g)} send={noop} runTicks={noop} onSkip={noop} />);
    expect(document.querySelector("[data-call-prompt]")).toBeNull();
    expect(screen.getByLabelText("Manager's calls")).toBeTruthy();
    expect(document.querySelectorAll(".callrow").length).toBeGreaterThan(0);
  });

  it("tablet: one prompt card beside the floor, with the cost on its button; Not now moves on for tonight", () => {
    const g = compNight();
    const sent: Command[] = [];
    render(<Service game={g} app={appOf(g)} send={(c) => sent.push(c)} runTicks={noop} onSkip={noop} />);
    const cards = document.querySelectorAll(".callprompt");
    expect(cards).toHaveLength(1);
    const first = cards[0]!.getAttribute("data-call-prompt");
    fireEvent.click(within(cards[0] as HTMLElement).getByRole("button", { name: "Not now" }));
    const after = document.querySelector(".callprompt");
    expect(after?.getAttribute("data-call-prompt") ?? null).not.toBe(first);
    expect(sent).toEqual([]);
  });

  it("a career watch shows no calls; the Jump in card says calls wait while she's on a station", () => {
    const g = compNight();
    render(<Service game={g} app={appOf(g)} send={noop} runTicks={noop} watch={{ title: "Your shift" }} />);
    expect(screen.queryByLabelText("Manager's calls")).toBeNull();
    expect(document.querySelector("[data-call-prompt]")).toBeNull();
    cleanup();
    render(<Service game={g} app={appOf(g)} send={noop} runTicks={noop} onJumpIn={noop} />);
    expect(screen.getByText(/Manager's calls wait while you're on a station/)).toBeTruthy();
  });

  it("the floor's markers: a waited-N-min pill per comp table, and the pass while the kitchen is pushed", () => {
    const g = compNight();
    const m = callMarks(g);
    expect(m.tables.length).toBe(callOffers(content, g).filter((o) => o.kind === "comp").length);
    for (const t of m.tables) expect(t.text).toMatch(/^waited \d+ min$/);
    const pushed = applyCommand(content, g, { type: "MANAGER_CALL", call: "push" }).state;
    expect(callMarks(pushed).pass).toMatch(/^Pushed · 60 min$/);
  });
});

describe("saves and co-op (R15-B)", () => {
  it("a mid-service save with a call running goes through the save envelope and the checks unchanged", () => {
    let g = compNight();
    g = applyCommand(content, g, { type: "MANAGER_CALL", call: "push" }).state;
    const top = callOffers(content, g).find((o) => o.kind === "comp" && !o.why);
    if (top) g = applyCommand(content, g, callCommand(top)).state;
    const back = checkedDecode(encodeSave(g, initialMeta()));
    expect(back.game.calls).toEqual(g.calls);
    expect(back.game.customers.filter((c) => c.compDish)).toEqual(g.customers.filter((c) => c.compDish));
  });

  it("live co-op: the host's pushed kitchen reaches the guest as state; an old guest ignores it; a guest can't send a call", () => {
    let g = compNight();
    g = applyCommand(content, g, { type: "MANAGER_CALL", call: "push" }).state;
    const top = callOffers(content, g).find((o) => o.kind === "comp" && !o.why);
    if (top) g = applyCommand(content, g, callCommand(top)).state;
    const base = decodeBase(encodeBase(g, "chef"))!;
    const wire = encodeFloor(g, base, { seq: 1, t: 1, ack: 0, rtt: null, guestOn: true });
    const f = decodeFloor(JSON.parse(JSON.stringify(wire)), base)!;
    expect(f.calls?.kitchen).toEqual({ mode: "push", until: g.calls!.kitchen!.until });
    if (top) expect(f.calls!.comped).toContain(top.ref);
    expect(hostCallNote("Alice", f)).toMatch(/^Alice pushed the kitchen: .* 60 more min\.$/);
    // hostile values are bounded or dropped
    const bad = decodeFloor({ ...wire, cl: [7, -5], cc: [999, "x"] }, base)!;
    expect(bad.calls).toBeUndefined();
    // without calls the floor message has no new keys (an old guest sees exactly what it always did)
    const plain = encodeFloor(compNight(), base, { seq: 2, t: 2, ack: 0, rtt: null, guestOn: true });
    expect(Object.keys(plain)).not.toContain("cl");
    // the guest's input check has no verb for a call
    for (const role of ["chef", "server"] as const) {
      expect(checkResult({ type: "MANAGER_CALL", call: "push" }, role)).toBeNull();
      expect(checkResult({ type: "MANAGER_CALL", call: "comp", customerId: "c1" }, role)).toBeNull();
    }
  });
});
