/**
 * Round 15 (D): the book of firsts and records. Derived from the game with no sim change; folded one day at a time it
 * matches a fold from scratch; old saves back-fill with "before the book began"; the memo survives the save check (a
 * damaged one is dropped, never the save); the reducer only moves it forward, toasts once and never in service; a daily
 * challenge never earns; rewards are cosmetic and gated; nextMilestoneHint is honest.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import type { DayResult, GameState } from "@full-plate/sim-core";
import { content, newGame, runStrategyDay, STRATEGIES, serialize } from "../sim";
import {
  bookOf, milestonesFrom, MILESTONES, nextMilestoneHint, nextUp, toastText, yearEndingOn, type MsCtx,
} from "../lib/milestones";
import { unlocked, REWARDS } from "../lib/milestoneRewards";
import { defaultBrand, parseBrand, MOTIFS, encodeBrand, uniformPatch } from "../lib/brand";
import { initialMeta, type MilestonesMemo, type PathMeta } from "../state/paths";
import { encodeSave, decodeSave } from "../state/save";
import { validateLoaded } from "../state/saveCheck";
import { appReducer, initialAppState } from "../state/gameReducer";
import { autosaveKey } from "../state/useSaves";
import { MilestonesCard, MilestonesEvening } from "../screens/Milestones";
import { MilestonesBook, YearReview } from "../screens/MilestonesBook";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { decodeSaveFile } from "../state/saveFiles";
import { milestonesSchema } from "../state/saveCheck";

const start = (seed = 7): GameState => newGame(content, { type: "NEW_GAME", seed, districtId: "high_street", restaurantName: "Page Turner", difficulty: "normal" });
const metaOf = (extra: Partial<PathMeta> = {}): PathMeta => ({ ...initialMeta("owner"), ...extra });
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Plays `days` with a bot, folding the book every evening like App does. */
function play(days: number, strat: keyof typeof STRATEGIES = "balanced", seed = 7) {
  let g = start(seed);
  let memo: MilestonesMemo | undefined;
  const toasts: { day: number; text: string }[] = [];
  while (g.day < days && g.phase !== "gameover") {
    g = runStrategyDay(content, g, STRATEGIES[strat]);
    const r = milestonesFrom({ game: g, meta: metaOf({ milestones: memo }) }, memo ? clone(memo) : undefined);
    const t = toastText(r.fresh);
    if (t) toasts.push({ day: g.history.at(-1)!.day, text: t });
    memo = r.memo;
  }
  return { g, memo: memo!, toasts };
}

afterEach(cleanup);

describe("Round 15 D — the book of firsts", () => {
  it("has about forty milestones, unique ids, none that reward bad play", () => {
    expect(MILESTONES.length).toBeGreaterThanOrEqual(38);
    expect(MILESTONES.length).toBeLessThanOrEqual(50);
    expect(new Set(MILESTONES.map((m) => m.id)).size).toBe(MILESTONES.length);
    const bad = /bust|bankrupt|close|lose|loss|walk out|walked out|fire /i;
    for (const m of MILESTONES) expect(`${m.title} ${m.text}`).not.toMatch(bad);
    for (const m of MILESTONES.filter((x) => x.hidden)) expect(m.hint).toBeTruthy();
    for (const r of REWARDS) expect(MILESTONES.some((m) => m.id === r.milestone)).toBe(true);
  });

  it("folded day by day equals a fold from scratch, and one toast at most each evening", () => {
    const { g, memo, toasts } = play(60);
    const scratch = milestonesFrom({ game: g, meta: metaOf() }).memo;
    // a fresh game's history starts at day 0, so nothing is "before the book began" and the days agree
    // the bank balance is a moment, not a history: a back-fill can't know it was ever over £10,000
    const keys = (o: object) => Object.keys(o).filter((k) => k !== "cash_10k").sort();
    expect(keys(scratch.got)).toEqual(keys(memo.got));
    // nights the history shows get the same day and line; state-only pages a back-fill can't date say "before the book began"
    const NIGHTLY = ["first_night", "first_profit", "profit_week", "night_500", "full_house", "rave_night", "critic", "full_menu", "plate_90", "dish_100", "covers_100", "covers_1000", "decor_first", "hands_first"];
    for (const id of NIGHTLY) expect(scratch.got[id]).toEqual(memo.got[id]);
    for (const [id, [d]] of Object.entries(scratch.got)) if (!NIGHTLY.includes(id)) expect(d === -1 || d === memo.got[id]![0]).toBe(true);
    expect(scratch.c).toEqual(memo.c);
    expect(scratch.rec).toEqual(memo.rec);
    expect(memo.got.first_night?.[0]).toBe(0);
    expect(Object.values(memo.got).every(([d]) => d >= 0)).toBe(true);
    expect(new Set(toasts.map((t) => t.day)).size).toBe(toasts.length);
    expect(memo.c.covers).toBe(g.stats.totalCovers);
    // a refold of the same day earns nothing new
    expect(milestonesFrom({ game: g, meta: metaOf({ milestones: memo }) }, clone(memo)).fresh).toEqual([]);
  }, 120_000);

  it("a reload mid-run replays to the same pages (not farmable)", () => {
    const a = play(30, "typical", 9);
    const b = play(30, "typical", 9);
    expect(b.memo).toEqual(a.memo);
  }, 60_000);

  it("an old save back-fills quietly; what's beyond the history is 'before the book began'", () => {
    const { g } = play(40);
    // an old save whose history no longer starts at day 0 (what happens after day 400)
    const old: GameState = { ...g, history: g.history.slice(20) };
    const r = milestonesFrom({ game: old, meta: metaOf() });
    expect(r.fresh).toEqual([]);
    expect(r.memo.from).toBe(20);
    expect(r.memo.got.first_night?.[0]).toBe(-1);
    expect(r.memo.c.covers).toBe(g.stats.totalCovers);
    render(<MilestonesBook game={old} meta={metaOf({ milestones: r.memo })} onClose={() => {}} />);
    expect(screen.getByTestId("ms-before")).toBeTruthy();
    expect(screen.getAllByText(/Before the book began/).length).toBeGreaterThan(0);
  }, 60_000);

  it("a year ends with its numbers in the book, kept past the 400-day history", () => {
    const { g, memo } = play(420, "balanced", 7);
    expect(g.history[0]!.day).toBeGreaterThan(0);
    const y1 = memo.years?.find((y) => y.y === 1);
    expect(y1).toBeTruthy();
    expect(y1!.from).toBe(0);
    expect(y1!.open).toBeGreaterThan(200);
    expect(memo.got.year_one?.[0]).toBe(364);
    expect(yearEndingOn(364)).toBe(1);
    expect(yearEndingOn(363)).toBeUndefined();
    render(<YearReview game={g} meta={metaOf({ milestones: memo })} year={1} onClose={() => {}} />);
    expect(screen.getByTestId("year-review").textContent).toMatch(/Nights open/);
  }, 600_000);

  it("the memo survives a save round trip; a damaged one is dropped with a note, the save still loads", () => {
    const { g, memo } = play(20);
    const meta = metaOf({ milestones: memo });
    const ok = validateLoaded(decodeSave(encodeSave(g, meta)));
    expect(ok.meta.milestones).toEqual(memo);
    const bad = clone(memo) as unknown as { got: Record<string, unknown> };
    bad.got.first_night = ["yesterday", 5];
    const l = validateLoaded(decodeSave(encodeSave(g, { ...meta, milestones: bad as unknown as MilestonesMemo })));
    expect(l.meta.milestones).toBeUndefined();
    expect(l.repairs?.some((x) => /book of firsts/.test(x))).toBe(true);
    // the sim state is untouched by the book
    expect(serialize(l.game)).toBe(serialize(ok.game));
  }, 60_000);

  it("the reducer moves the book forward only, toasts in the evening only and never over another toast", () => {
    const { g, memo } = play(10);
    const s0 = { ...initialAppState, game: g, meta: metaOf() };
    const evening = { ...s0, game: { ...g, phase: "evening" as const } };
    const a = appReducer(evening, { type: "milestonesMemo", memo, toast: "🎉 In the book: Doors open" });
    expect(a.meta.milestones).toBe(memo);
    expect(a.toast?.tone).toBe("good");
    const older = { ...memo, day: memo.day - 1 };
    expect(appReducer(a, { type: "milestonesMemo", memo: older }).meta.milestones).toBe(memo);
    const service = { ...s0, game: { ...g, phase: "service" as const } };
    const mid = appReducer(service, { type: "milestonesMemo", memo, toast: "x" });
    expect(mid.toast).toBeNull();
    expect(mid.meta.milestones).toBeUndefined(); // a fold landing mid-service waits for the evening
    const busy = { ...evening, toast: { id: 1, text: "Refused", tone: "bad" as const } };
    expect(appReducer(busy, { type: "milestonesMemo", memo, toast: "x" }).toast?.text).toBe("Refused");
    // friends notes: only into a started book, never in a challenge
    const noted = appReducer({ ...s0, meta: metaOf({ milestones: memo }) }, { type: "milestoneNote", id: "friends_share" });
    expect(noted.meta.milestones?.got.friends_share?.[0]).toBe(g.day);
    const ch = metaOf({ milestones: memo, challenge: { date: "2026-11-14", startDay: 0, startCash: 0, startPopularity: 0, target: 1 } });
    expect(appReducer({ ...s0, meta: ch }, { type: "milestoneNote", id: "friends_share" }).meta.milestones?.got.friends_share).toBeUndefined();
    // a new page changes the autosave key, so it is saved at once
    expect(autosaveKey(g, metaOf({ milestones: memo }))).not.toBe(autosaveKey(g, metaOf({ milestones: { ...memo, got: { ...memo.got, zz: [1, ""] } } })));
  }, 60_000);

  it("next up is honest and nextMilestoneHint gives at most one row, never on day 1 or in a challenge", () => {
    const { g, memo } = play(25);
    const c: MsCtx = { game: g, meta: metaOf({ milestones: memo }) };
    const up = nextUp(c, 3);
    expect(up.length).toBeLessThanOrEqual(3);
    for (const x of up) { expect(x.got).toBeUndefined(); expect(x.def.hidden).toBeFalsy(); expect(x.share).toBeGreaterThanOrEqual(0.25); expect(x.share).toBeLessThan(1); }
    const covers = bookOf(c).entries.find((e) => e.def.id === "covers_1000");
    if (covers?.progress) expect(covers.progress[0]).toBe(Math.min(1000, g.stats.totalCovers));
    const h = nextMilestoneHint(g, c.meta);
    if (h) { expect(h.have / h.need).toBeGreaterThanOrEqual(0.5); expect(h.text).toMatch(/to go/); }
    expect(nextMilestoneHint(start(), metaOf())).toBeUndefined();
    expect(nextMilestoneHint(g, { ...c.meta, challenge: { date: "2026-11-14", startDay: 0, startCash: 0, startPopularity: 0, target: 1 } })).toBeUndefined();
    expect(nextMilestoneHint(g, { ...c.meta, mode: "career" })).toBeUndefined();
  }, 60_000);

  it("rewards are cosmetic, gated by the book, and never change a default brand", () => {
    expect(unlocked(undefined)).toEqual([]);
    const memo = { got: { night_500: [3, ""], full_team: [9, ""] } } as unknown as MilestonesMemo;
    expect(unlocked(memo).map((r) => r.value).sort()).toEqual(["bistro", "trophy"]);
    for (let i = 0; i < 400; i++) {
      const b = defaultBrand(`Place ${i}`);
      expect((MOTIFS as readonly string[]).includes(b.motif)).toBe(true);
      expect(b.uniform).not.toBe("bistro");
    }
    const b = { ...defaultBrand("Crown & Anchor"), motif: "crown" as const, uniform: "bistro" as const };
    expect(parseBrand(encodeBrand(b), defaultBrand("x"))).toEqual(b);
    expect(uniformPatch("server", "bistro", "#123456", "#abcdef").apron).toBe("#123456");
  });

  it("Restaurant tab entry and Evening line: counts, the book, tonight's new pages", () => {
    const { g, memo } = play(8);
    const meta = metaOf({ milestones: memo });
    const { unmount } = render(<MilestonesCard game={g} meta={meta} />);
    expect(screen.getByTestId("milestones-card").textContent).toMatch(new RegExp(`${Object.keys(memo.got).length} of`));
    unmount();
    const r = g.history.at(-1) as DayResult;
    const tonight = { ...memo, got: { ...memo.got, night_500: [r.day, "test"] as [number, string] } };
    render(<MilestonesEvening game={g} result={r} meta={metaOf({ milestones: tonight })} />);
    expect(screen.getByTestId("milestones-evening").textContent).toMatch(/New in the Book of firsts: .*Big night/);
    expect(screen.getByTestId("milestones-evening").textContent).toMatch(/trophy/);
    // nothing for a challenge or a career
    const { container } = render(<MilestonesCard game={g} meta={metaOf({ milestones: memo, mode: "career" })} />);
    expect(container.textContent).toBe("");
  }, 60_000);

  it("the book shows hidden pages as a hint until met", () => {
    const { g, memo } = play(5);
    render(<MilestonesBook game={g} meta={metaOf({ milestones: memo })} onClose={() => {}} />);
    const sealed = screen.getByTestId("ms-night_2000");
    expect(sealed.textContent).toMatch(/still sealed/);
    expect(sealed.textContent).not.toMatch(/Champagne/);
    expect(screen.queryByTestId("ms-empire_two")).toBeNull(); // a path's pages only on that path
    fireEvent.keyDown(document, { key: "Escape" });
  }, 60_000);

  it("every corpus save back-fills a book quietly, and the book passes the save check", async () => {
    const DIR = join(__dirname, "fixtures/corpus");
    const { files } = JSON.parse(readFileSync(join(DIR, "index.json"), "utf8")) as { files: { file: string; kind: string }[] };
    let books = 0;
    for (const f of files) {
      const text = gunzipSync(readFileSync(join(DIR, f.file))).toString("utf8");
      const raw = f.kind === "savefile" ? (await decodeSaveFile(text)).raw : text;
      const l = validateLoaded(decodeSave(raw));
      if (l.meta.mode !== "owner" || !l.game.history.length) continue;
      const r = milestonesFrom({ game: l.game, meta: l.meta });
      expect(r.fresh, f.file).toEqual([]);
      expect(() => milestonesSchema(JSON.parse(JSON.stringify(r.memo)), "m"), f.file).not.toThrow();
      const again = validateLoaded(decodeSave(encodeSave(l.game, { ...l.meta, milestones: r.memo })));
      expect(again.meta.milestones, f.file).toEqual(r.memo);
      books++;
    }
    expect(books).toBeGreaterThan(15);
  }, 120_000);
});
