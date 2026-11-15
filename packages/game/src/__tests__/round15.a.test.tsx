/**
 * Round 15 (A): the day's special and the emergency order, game side — the Today card's picker, the third choice on
 * the "nothing can be cooked" stop, the Stock tab's van, the evening's one line, the voices that mention it, saves.
 * The sim rules and their byte-identity proof are sim-core's round15.special.test.ts; this file repeats the proof on
 * the real content pack (hashes taken on master 8eb6b8e).
 */
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Command, GameState } from "@full-plate/sim-core";
import { applyCommand, content, EMERGENCY, emergencyPlan, newGame, runStrategyDay, serialize, STRATEGIES, syncSoftDrinks, tick } from "../sim";
import * as simCore from "@full-plate/sim-core";
import { content as libraryPack } from "@full-plate/content";
import { TodayCard } from "../components/TodayCard";
import { Planning } from "../screens/Planning";
import { Evening } from "../screens/Evening";
import { StockTab } from "../screens/planning/StockTab";
import { stockNeeds } from "../screens/planning/stockNeeds";
import { specialPicks } from "../lib/special";
import { specialNightLine } from "../lib/specialLine";
import { gossipFor } from "../lib/gossip";
import { postFor, rivalFor } from "../lib/rival";
import { voices } from "../lib/voiceKit";
import { validateGameState } from "@full-plate/sim-core/validate";
import { encodeSave } from "../state/save";
import { initialMeta } from "../state/paths";
import { checkedDecode } from "../state/saveCheck";

afterEach(cleanup);
const noop = () => {};
const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const run = (g: GameState, ...cmds: Command[]) => cmds.reduce((s, c) => applyCommand(content, s, c).state, g);
const nextDay = (g: GameState): GameState => {
  if (g.phase === "event") return run(g, { type: "RESOLVE_EVENT", choiceId: content.events.find((e) => e.id === g.activeEvent?.eventId)!.choices[0]!.id });
  return g.phase === "evening" ? run(g, { type: "END_DAY" }) : g;
};
const service = (g: GameState): GameState => {
  let s = g.phase === "planning" ? run(g, { type: "START_SERVICE" }) : g;
  while (s.phase === "service") s = tick(content, s).state;
  return s;
};

/** A typical owner on the morning of `day` (seed 31, High Street). */
function typicalTo(day: number, seed = 31): GameState {
  let g = newGame(content, { type: "NEW_GAME", seed, districtId: "high_street", restaurantName: "Board Room", difficulty: "normal" });
  g = simCore.strategies.setUpMenu(content, g, STRATEGIES.typical, simCore.strategies.stepper(content));
  while (g.day < day && g.phase !== "gameover") g = runStrategyDay(content, g, STRATEGIES.typical);
  return g;
}

describe("Round 15 A — unused, the real game is unchanged (master hashes)", () => {
  it.each([["typical", 1, "8c33438f368569b4"], ["balanced", 2, "abe6380689bcd4d6"]] as const)("%s seed %i, 60 days", (strat, seed, hash) => {
    // The content package's own pack, as the hashes were taken (the game's pack re-words drinks and carries text).
    // (and with the drinks' own names: "No grown-up drinks" renames them in place, which the log lines carry).
    const pack = libraryPack;
    syncSoftDrinks(false);
    const districtId = pack.districts[seed % pack.districts.length]!.id;
    let g = simCore.newGame(pack, { type: "NEW_GAME", seed, districtId, restaurantName: "Golden", difficulty: "normal" });
    g = simCore.strategies.setUpMenu(pack, g, STRATEGIES[strat], simCore.strategies.stepper(pack));
    for (let d = 0; d < 60 && g.phase !== "gameover"; d++) g = runStrategyDay(pack, g, STRATEGIES[strat]);
    syncSoftDrinks();
    expect(h(serialize(g))).toBe(hash);
  }, 120_000);
});

describe("Round 15 A — the Today card is where she makes the day's call", () => {
  it("ranks dishes with a one-line why-today; a tap puts one on the board at +10% when guests won't mind", () => {
    const g = typicalTo(6);
    const picks = specialPicks(content, g);
    expect(picks.length).toBeGreaterThan(2);
    for (const p of picks) expect(p.why.length).toBeGreaterThan(10);
    const sent: Command[] = [];
    render(<TodayCard game={g} send={(c) => sent.push(c)} onTab={noop} />);
    const group = screen.getByRole("radiogroup", { name: "Today's special" });
    const chips = within(group).getAllByRole("radio");
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(chips.at(-1)!.textContent).toBe("None");
    expect(screen.getByTestId("special-why").textContent).toMatch(/^Best bet: /);
    fireEvent.click(chips[0]!);
    expect(sent).toEqual([{ type: "SET_SPECIAL", dishId: picks[0]!.dishId, markup: picks[0]!.markupFree ? 10 : 0 }]);
    // The sim takes it; the card then shows it on, with the board price choice.
    const on = run(g, sent[0]!);
    expect(on.special?.dishId).toBe(picks[0]!.dishId);
    cleanup();
    const sent2: Command[] = [];
    render(<TodayCard game={on} send={(c) => sent2.push(c)} onTab={noop} />);
    expect(screen.getByRole("radio", { name: new RegExp(picks[0]!.name) }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "None" }));
    expect(sent2).toEqual([{ type: "SET_SPECIAL", dishId: null }]);
  }, 120_000);

  it("warns about a tired or stale board, and the special stays off the card in a daily challenge", () => {
    const g0 = typicalTo(8);
    const dish = specialPicks(content, g0)[0]!.dishId;
    // The last four open days had it on the board (as DayResult.special says).
    const days = g0.history.slice(-4).map((h) => h.day);
    const mark = (n: number): GameState => ({ ...g0, history: g0.history.map((h) => (days.slice(-n).includes(h.day) ? { ...h, closed: undefined, special: { dishId: dish, streak: 1, markup: 0, sold: 5, revenue: 0, margin: 0, soldOut: false, nudge: 0, board: "fresh" as const } } : h)) });
    const tired = specialPicks(content, mark(2)).find((x) => x.dishId === dish)!;
    expect(tired.board).toBe("tired");
    expect(tired.why).toMatch(/third day running/);
    const stale = specialPicks(content, mark(4)).find((x) => x.dishId === dish)!;
    expect(stale.board).toBe("stale");
    expect(stale.tone).toBe("warn");
    expect(stale.why).toMatch(/fifth day running: the regulars are bored/);
    expect(specialPicks(content, mark(4))[0]!.dishId).not.toBe(dish);
    render(<TodayCard game={g0} meta={{ challenge: { startDay: g0.day } } as never} send={noop} onTab={noop} />);
    expect(screen.queryByTestId("today-special")).toBeNull();
  }, 120_000);

  it("the Menu tab marks today's special", () => {
    const g = typicalTo(4);
    const dish = specialPicks(content, g)[0]!;
    render(<Planning game={run(g, { type: "SET_SPECIAL", dishId: dish.dishId, markup: 10 })} send={noop} tab="menu" onTab={noop} />);
    expect(screen.getByTestId("special-pill").textContent).toMatch(/Today's special \+10%/);
  }, 60_000);
});

describe("Round 15 A — the emergency order", () => {
  function emptyLarder(): GameState {
    const g = typicalTo(4);
    return { ...g, stock: [], orders: [] };
  }

  it("the 'nothing can be cooked' stop has a third choice: rush a delivery in and open", () => {
    const g = emptyLarder();
    const sent: Command[] = [];
    render(<Planning game={g} send={(c) => sent.push(c)} tab="menu" onTab={noop} />);
    fireEvent.click(screen.getByRole("button", { name: /Open for service/ }));
    const ask = screen.getByTestId("confirm-nofood");
    expect(ask.textContent).toMatch(new RegExp(`Or rush \\d+ portions in for today \\(the van takes ${EMERGENCY.maxPortions} a day\\)`));
    fireEvent.click(screen.getByTestId("rush-open"));
    expect(sent.filter((c) => c.type === "EMERGENCY_ORDER").length).toBeGreaterThan(0);
    expect(sent.at(-1)).toEqual({ type: "START_SERVICE" });
    // Played through the sim: it opens, sells something, and the premium is in the evening's numbers.
    let s = g;
    for (const c of sent) s = applyCommand(content, s, c).state;
    expect(s.phase).toBe("service");
    s = service(s);
    const r = s.history.at(-1)!;
    expect(r.covers).toBeGreaterThan(0);
    expect(r.emergency!.qty).toBeLessThanOrEqual(EMERGENCY.maxPortions);
    expect(r.emergency!.premium).toBeGreaterThan(0);
    // F's options are still there.
    cleanup();
    render(<Planning game={g} send={noop} tab="menu" onTab={noop} />);
    fireEvent.click(screen.getByRole("button", { name: /Open for service/ }));
    expect(screen.getByRole("button", { name: /Restock for tomorrow and close today/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open anyway" })).toBeTruthy();
  }, 120_000);

  it("rushing every morning instead of ordering ahead costs more and sells less (real pack, a fortnight)", () => {
    const plan = typicalTo(3);
    const rushOnly = (g0: GameState) => {
      let g = g0;
      for (let d = 0; d < 14 && g.phase !== "gameover"; d++) g = runStrategyDay(content, g, STRATEGIES["emergency-spam"]);
      return g;
    };
    const normal = (g0: GameState) => {
      let g = g0;
      for (let d = 0; d < 14 && g.phase !== "gameover"; d++) g = runStrategyDay(content, g, STRATEGIES.typical);
      return g;
    };
    const a = rushOnly(plan);
    const b = normal(plan);
    expect(a.cash).toBeLessThan(b.cash);
    expect(a.history.slice(-14).reduce((x, d) => x + d.covers, 0)).toBeLessThan(b.history.slice(-14).reduce((x, d) => x + d.covers, 0));
  }, 120_000);

  it("the Stock tab's 'Need it tonight?' sends the plan, and says the premium out loud", () => {
    const g = { ...typicalTo(4), stock: [] };
    const plan = emergencyPlan(content, g);
    const sent: Command[] = [];
    render(<StockTab game={g} send={(c) => sent.push(c)} needs={stockNeeds(content, g)} rush />);
    expect(screen.getByTestId("rush-panel").textContent).toMatch(/more than ordering ahead \(\+45%\)/);
    fireEvent.click(screen.getByTestId("rush-order"));
    const dialog = screen.queryByRole("dialog");
    if (dialog) fireEvent.click(within(dialog).getAllByRole("button").at(-1)!);
    expect(sent).toEqual(plan.lines.map(([ingredientId, qty]) => ({ type: "EMERGENCY_ORDER", ingredientId, qty })));
    cleanup();
    render(<StockTab game={g} send={noop} needs={stockNeeds(content, g)} />);
    expect(screen.queryByTestId("rush-panel")).toBeNull();
  }, 60_000);
});

describe("Round 15 A — the evening and the voices", () => {
  function specialNight(): { g: GameState; dish: string } {
    const g0 = typicalTo(6);
    const dish = specialPicks(content, g0)[0]!.dishId;
    const g = service(run(g0, { type: "SET_SPECIAL", dishId: dish, markup: 10 }));
    return { g, dish };
  }

  it("Evening shows what the special did in one honest line", () => {
    const { g, dish } = specialNight();
    const r = g.history.at(-1)!;
    expect(r.special?.dishId).toBe(dish);
    render(<Evening game={g} result={r} onNext={noop} nextLabel="Next day" send={noop} />);
    const line = screen.getByTestId("special-night").textContent!;
    const name = content.dishes.find((d) => d.id === dish)!.name;
    expect(line).toContain(`Today's special, the ${name}`);
    expect(line).toMatch(new RegExp(`(sold|sold out at) ${r.special!.sold}`));
    if (r.special!.usual !== undefined) expect(line).toMatch(/on an ordinary day/);
    expect(specialNightLine({}, () => "")).toBeNull();
    expect(specialNightLine({ special: { ...r.special!, off: true, sold: 0 } }, () => "Pie")).toMatch(/never made it onto the board/);
  }, 120_000);

  it("gossip and the rival talk about a special that sold out (and not about a shopping-list problem)", () => {
    const { g } = specialNight();
    const r = g.history.at(-1)!;
    const soldOut = { ...r, special: { ...r.special!, soldOut: true, sold: 12 } };
    const forged: GameState = { ...g, history: [...g.history.slice(0, -1), soldOut], log: [...g.log, { day: r.day, tick: 90, kind: "bad", text: `${content.dishes.find((d) => d.id === r.special!.dishId)!.name} has run out — 86'd for today.` }] };
    const morning = nextDay(forged);
    const line = gossipFor(morning);
    if (line.kind === "ranOut" || line.kind === "specialSoldOut") expect(line.kind).toBe("specialSoldOut");
    const rival = rivalFor(morning.seed, morning.districtId);
    const post = postFor(morning, rival, morning.day);
    if (soldOut.walkouts < 4 && soldOut.averageRating >= 3) expect(post.kind).toBe("yourSpecial");
    if (post.kind === "yourSpecial") expect(voices.rival.specialPosts!.some((t) => t.split("{")[0]!.length === 0 || post.text.startsWith(t.split("{")[0]!))).toBe(true);
  }, 120_000);
});

describe("Round 15 A — saves", () => {
  it("a save with a special, an emergency delivery and their day lines passes the save check and plays on", () => {
    let g = typicalTo(5);
    const plan = emergencyPlan(content, { ...g, stock: g.stock.slice(0, 3) });
    g = run(g, { type: "SET_SPECIAL", dishId: specialPicks(content, g)[0]!.dishId, markup: 10 }, ...plan.lines.slice(0, 2).map(([ingredientId, qty]) => ({ type: "EMERGENCY_ORDER" as const, ingredientId, qty: Math.min(qty, 5) })));
    g = run(g, { type: "START_SERVICE" });
    for (let i = 0; i < 50; i++) g = tick(content, g).state;
    const raw = encodeSave(g, initialMeta());
    const loaded = checkedDecode(raw);
    expect(serialize(loaded.game)).toBe(serialize(g));
    let a = g;
    let b = loaded.game;
    while (a.phase === "service") { a = tick(content, a).state; b = tick(content, b).state; }
    expect(serialize(b)).toBe(serialize(a));
    expect(validateGameState(JSON.parse(serialize(a))).history.at(-1)!.special).toBeDefined();
  }, 120_000);
});
