/**
 * Round 15 (F): hands-on levels on the game side — personal bests (device + save), unlocks, the level picked for real
 * shifts, the save schema, the reducer, the practice kitchen on My shift (no effect on the restaurant), the pause card,
 * the slow-motion first run, and live co-op staying at the shift before levels.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ShiftSummary } from "@full-plate/handson";
import { PLAYER_ID } from "@full-plate/sim-career";
import { HandsOnShift, type HandsOnRemote } from "../screens/HandsOnShift";
import {
  bestKey, chooseLevel, chosenLevel, cleanBests, markMechanic, mechanicKey, mechanicSeen, mergeBests, readBests, recordShift, unlockedLevel, unlockLine, writeBests,
} from "../screens/handsonLevels";
import { PracticeCard } from "../screens/career/MyShift";
import { prefsStorage, resetStorageForTests } from "../lib/storage";
import { resetSettingsCache } from "../lib/settings";
import { appReducer } from "../state/gameReducer";
import { checkedDecode } from "../state/saveCheck";
import { encodeSave } from "../state/save";
import { careerChefStart } from "./handsOnHarness";

/** rAF we drive by hand: each `frames(n)` runs n frames 1/60 s apart. */
let queue: FrameRequestCallback[] = [];
let clock = 0;
function frames(n: number) {
  for (let i = 0; i < n; i++) {
    clock += 1000 / 60;
    const q = queue; queue = [];
    act(() => { for (const cb of q) cb(clock); });
  }
}

beforeAll(() => {
  const ctx = new Proxy({}, { get: (_, k) => (k === "measureText" ? (() => ({ width: 10 })) : (() => ({ addColorStop() {} }))) });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement["getContext"];
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { queue.push(cb); return queue.length; }) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});
beforeEach(() => { queue = []; localStorage.clear(); resetStorageForTests(); resetSettingsCache(); });
afterEach(() => { cleanup(); localStorage.clear(); resetStorageForTests(); });

const sum = (p: Partial<ShiftSummary>): ShiftSummary => ({
  role: "chef", points: 0, stars: 0, plates: 0, meanQuality: 0, speedPct: 0, served: 0, cleared: 0, payments: 0, drops: 0, dropCost: 0, lines: [], tip: "", ...p,
});

describe("R15-F: bests and unlocks", () => {
  it("records the better of each field, unlocks Line at ★★ Trainee and Head at ★★ Line, per role", () => {
    let b = recordShift({}, sum({ points: 300, stars: 1, level: 0, breakdown: { level: 0, clean: 3, best: 3, late: 0, mod: 0, drop: 0, timing: 0 } }));
    expect(b.bests["chef:0"]).toEqual({ points: 300, stars: 1, streak: 3 });
    expect(b.unlocked).toBeUndefined();
    b = recordShift(b.bests, sum({ points: 200, stars: 2, level: 0 }));
    expect(b.bests["chef:0"]).toEqual({ points: 300, stars: 2, streak: 3 });
    expect(b.unlocked).toBe(1);
    expect(unlockedLevel(b.bests, "chef")).toBe(1);
    expect(unlockedLevel(b.bests, "bar")).toBe(0);
    expect(unlockLine(b.bests, "chef")).toBe("Head opens with ★★ at Line");
    b = recordShift(b.bests, sum({ points: 900, stars: 2, level: 1 }));
    expect(b.unlocked).toBe(2);
    expect(unlockLine(b.bests, "chef")).toBeUndefined();
    // a shift with no level (live co-op) changes nothing
    expect(recordShift(b.bests, sum({ points: 9999, stars: 3 })).bests).toBe(b.bests);
  });

  it("a malformed device value or save field never gets in; merging keeps the best of both", () => {
    expect(cleanBests({ "chef:0": { points: -1, stars: 2, streak: 1 }, "chef:9": { points: 1, stars: 1, streak: 1 }, "bar:1": { points: 10, stars: 4, streak: 1 }, "server:2": { points: 50, stars: 3, streak: 7 } }))
      .toEqual({ "server:2": { points: 50, stars: 3, streak: 7 } });
    expect(mergeBests({ "bar:0": { points: 100, stars: 1, streak: 9 } }, { "bar:0": { points: 50, stars: 2, streak: 2 } })).toEqual({ "bar:0": { points: 100, stars: 2, streak: 9 } });
    const st = prefsStorage();
    st.setItem("full-plate:handson:bests:v1", "{not json");
    expect(readBests(st)).toEqual({});
    writeBests(st, { "bar:0": { points: 5, stars: 0, streak: 0 } });
    expect(readBests(st)).toEqual({ "bar:0": { points: 5, stars: 0, streak: 0 } });
  });

  it("the level for real shifts is never above what's unlocked", () => {
    const st = prefsStorage();
    chooseLevel(st, "server", 2);
    expect(chosenLevel(st, "server", {})).toBe(0);
    expect(chosenLevel(st, "server", { "server:0": { points: 1, stars: 2, streak: 0 } })).toBe(1);
    expect(chosenLevel(st, "server", { "server:0": { points: 1, stars: 2, streak: 0 }, "server:1": { points: 1, stars: 3, streak: 0 } })).toBe(2);
  });

  it("storage blocked: nothing throws, and the visit still remembers", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    resetStorageForTests();
    const st = prefsStorage(); // memory for the visit
    writeBests(st, { "chef:1": { points: 7, stars: 1, streak: 1 } });
    expect(readBests(st)).toEqual({ "chef:1": { points: 7, stars: 1, streak: 1 } });
    markMechanic(st, "skip");
    expect(mechanicSeen(st, "skip")).toBe(true);
    expect(mechanicKey("skip").startsWith("full-plate:onboard:v1:")).toBe(true); // the account mirror carries it
    get.mockRestore(); set.mockRestore();
  });
});

describe("R15-F: bests travel with the save", () => {
  it("the schema keeps a good table, refuses a bad one, and an old save without one still loads", () => {
    const app = careerChefStart(5);
    const good = { ...app.meta, handsOnBests: { "chef:0": { points: 437, stars: 1 as const, streak: 4 } } };
    expect(checkedDecode(encodeSave(app.game!, good)).meta.handsOnBests).toEqual(good.handsOnBests);
    expect(checkedDecode(encodeSave(app.game!, app.meta)).meta.handsOnBests).toBeUndefined();
    expect(() => checkedDecode(encodeSave(app.game!, { ...app.meta, handsOnBests: { "chef:7": { points: 1, stars: 1, streak: 1 } } } as never))).toThrow();
    expect(() => checkedDecode(encodeSave(app.game!, { ...app.meta, handsOnBests: { "chef:0": { points: 1, stars: 9, streak: 1 } } } as never))).toThrow();
    // a summary with the new fields still passes the summary schema
    const withSummary = { ...app.meta, shiftSummary: { ...sum({ points: 10, stars: 1 }), level: 1, breakdown: { level: 1, clean: 1, best: 1, late: 0, mod: 0, drop: 0, timing: 0 } } } as never;
    expect(checkedDecode(encodeSave(app.game!, withSummary)).meta.shiftSummary).toMatchObject({ level: 1 });
  });

  it("the reducer keeps them in meta", () => {
    const app = careerChefStart(5);
    const next = appReducer(app, { type: "handsOnBests", bests: { "bar:2": { points: 5, stars: 0, streak: 1 } } });
    expect(next.meta.handsOnBests).toEqual({ "bar:2": { points: 5, stars: 0, streak: 1 } });
    expect(next.game).toBe(app.game);
  });
});

function shift(extra: Partial<Parameters<typeof HandsOnShift>[0]> = {}) {
  const app = careerChefStart(5);
  const game = { ...app.game!, phase: "service" as const };
  const sent: unknown[] = [];
  const ticks: number[] = [];
  const r = render(<HandsOnShift game={game} role="chef" playerStaffId={PLAYER_ID} jumpIn={false} runTicks={(n) => ticks.push(n)} sendResults={(x) => sent.push(...x)} onSkip={() => {}} onDone={() => {}} {...extra} />);
  return { ...r, sent, ticks };
}

describe("R15-F: the shift at a level", () => {
  it("solo: the bar names the level picked (clamped to what's unlocked); live co-op: no level at all", () => {
    chooseLevel(prefsStorage(), "chef", 1);
    shift({ bests: { "chef:0": { points: 700, stars: 2, streak: 5 } } });
    expect(screen.getByText(/^Line · Your shift · /)).toBeTruthy();
    cleanup();
    shift({ bests: {} });
    expect(screen.getByText(/^Trainee · Your shift/)).toBeTruthy();
    cleanup();
    const remote: HandsOnRemote = { onFrame() {}, layer: () => null };
    shift({ remote, bests: { "chef:0": { points: 700, stars: 2, streak: 5 } } });
    expect(screen.queryByText(/Trainee|Line|Head/)).toBeNull();
  });

  it("the pause card: the streak, what's cost points, the best here, and a switch to an unlocked level", () => {
    shift({ bests: { "chef:0": { points: 700, stars: 2, streak: 5 } }, level: 0 });
    fireEvent.click(screen.getByText("Skip")); // the onboarding
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }));
    expect(screen.getByRole("dialog", { name: /Paused · Trainee/ })).toBeTruthy();
    expect(screen.getByText(/What's cost you so far/)).toBeTruthy();
    expect(screen.getByText(/Your best at Trainee: 700 points ★★☆, a streak of 5/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Play at Line" }));
    expect(screen.getByText(/^Line · Your shift/)).toBeTruthy();
    expect(chosenLevel(prefsStorage(), "chef", { "chef:0": { points: 700, stars: 2, streak: 5 } })).toBe(1);
  });
});

describe("R15-F: the practice kitchen", () => {
  it("any job, any level, three minutes against a stand-in restaurant; the end card; only the bests come out", async () => {
    const onBests = vi.fn();
    render(<PracticeCard restaurant="Bella's" myRole="chef" onBests={onBests} />);
    expect(screen.getByRole("table", { name: "Your best scores" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bar" }));
    fireEvent.click(screen.getByRole("button", { name: "Head" }));
    fireEvent.click(screen.getByRole("button", { name: "Practise bar at Head" }));
    await screen.findByRole("dialog", { name: "Practice: Bar at Head" }, { timeout: 5000 });
    expect(screen.getByText("Head · Practice · Behind the bar")).toBeTruthy();
    fireEvent.click(screen.getByText("Skip")); // the how-to, first time
    frames(120);
    // the practice clock runs (an aria-modal overlay would hold it: lib/modal)
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    fireEvent.click(screen.getByText("End practice"));
    expect(await screen.findByRole("status", { name: /Practice over|A new best!/ })).toBeTruthy();
    expect(screen.getByText(/Try next time:/)).toBeTruthy();
    expect(screen.getByText(/Practice never touches the restaurant/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: /Practice:/ })).toBeNull();
    // real shifts: only Trainee until ★★ there
    expect(screen.getByRole("group", { name: "Level for your shifts" }).querySelectorAll("button")).toHaveLength(1);
    expect(screen.getByText(/Line opens with ★★ at Trainee — practice counts/)).toBeTruthy();
    void bestKey;
  });
});
