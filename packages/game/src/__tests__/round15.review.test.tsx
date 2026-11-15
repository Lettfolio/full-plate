/**
 * Round 15 review: where the six branches meet.
 * - B × E: a forged manager's call from the admitted guest or from a third account never reaches the host's sim.
 * - D × E: the visit card's milestone count is clamped to the book's size; the friends moments are noted.
 * - The challenge (and a career) refuse the owner-only commands (special, emergency van, calls) even when hand-sent.
 * - Nicknames are chosen from the fixed list (no typed text another player sees).
 * - D's "next in the book" row on A's Today card: only when it has something, never on day 1.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appReducer, type AppState } from "../state/gameReducer";
import { decodeSave } from "../state/save";
import { content } from "../sim";
import { known } from "../lib/visit";
import { guestJoin, hostStart, watchGuest } from "../lib/coop/session";
import { LiveHost, tagOf, TOPIC, type RoomMsg } from "../lib/coop/realtime";
import { loadedApp } from "./fixtures/corpus/playDay";
import { RuleDb } from "./ruleDb";
import { cleanNick, MAX_MILESTONES, NICKS } from "../state/share";
import { MILESTONES, nextMilestoneHint } from "../lib/milestones";
import { initialMeta } from "../state/paths";

const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
const DIR = join(__dirname, "fixtures/corpus");
const SRC = join(__dirname, "..");
const src = (f: string) => readFileSync(join(SRC, f), "utf8");

function corpusApp(): AppState {
  const raw = gunzipSync(readFileSync(join(DIR, "r11-owner-staffed-normal-d40.json.gz"))).toString("utf8");
  let s = loadedApp(decodeSave(raw));
  for (let i = 0; i < 6 && s.game!.phase !== "planning"; i++) {
    s = s.game!.phase === "service" ? appReducer(s, { type: "skipShift" }) : s.game!.phase === "event"
      ? appReducer(s, { type: "command", cmd: { type: "RESOLVE_EVENT", choiceId: content.events.find((e) => e.id === s.game!.activeEvent?.eventId)!.choices[0]!.id } })
      : appReducer(s, { type: "nextDay" });
  }
  return s;
}
function hostInService(): AppState {
  let s = appReducer(corpusApp(), { type: "command", cmd: { type: "START_SERVICE" } });
  s = appReducer(s, { type: "handsOnStart", meta: { role: "chef", jumpIn: true } });
  for (let i = 0; i < 40; i++) s = appReducer(s, { type: "ticks", n: 1 });
  return s;
}
const tagged = (peer: string, nonce: string, data: Record<string, unknown>, by: string | null, topic: string = TOPIC.in): RoomMsg =>
  ({ peer, by, isMe: false, sameTab: false, kind: "viewer", topic, data: { s: tagOf(nonce, peer), ...data } });

describe("Round 15 review: B × E — no calls from the guest's side", () => {
  it("a forged call from the admitted guest or a third account is dropped; the host's sim never sees one", async () => {
    const db = RuleDb.create("u_alice");
    const alice = { db, uid: "u_alice" };
    const { code, writer } = await hostStart(alice, "Alice", Date.now());
    const bob = await guestJoin({ db: db.as("u_bob"), uid: "u_bob" }, code, "Bob", known.dish);
    expect(bob.ok).toBe(true);
    let guestId: string | null = null, gen = "";
    const stop = watchGuest(alice, writer, code, known.dish, (g, id) => { if (id) guestId = id; gen = String(g?.joinedAt ?? 0); });
    await settle();
    expect(guestId).toBe("u_bob");

    const box = { app: hostInService(), now: 1000 };
    const applied: unknown[] = [];
    const nonce = "r".repeat(24);
    const host: LiveHost = new LiveHost({
      emit: () => {}, now: () => box.now, setSimRole: () => {},
      apply: (results) => { applied.push(...results); box.app = appReducer(box.app, { type: "handsOnResults", results }); host.setGame(box.app.game!); },
    }, { nonce, hostRole: "chef" });
    host.setMe("H");
    host.setGame(box.app.game!);
    host.setPartner({ by: guestId, gen });
    const forged = [{ type: "MANAGER_CALL", call: "push" }, { type: "MANAGER_CALL", call: "comp", customerId: box.app.game!.customers[0]?.id ?? "c1" }, { type: "MANAGER_CALL", call: "home", staffId: box.app.game!.staff[0]!.id }];
    for (let i = 0; i < 12; i++) {
      box.now += 400;
      host.hear(tagged("B", nonce, { k: "hi" }, "u_bob"));
      host.hear(tagged("B", nonce, { k: "act", p: [[i + 1, forged]] }, "u_bob"));
      host.hear(tagged("M", nonce, { k: "act", p: [[i + 1, forged]] }, "u_mallory"));
    }
    expect(applied.some((r) => (r as { type?: string }).type === "MANAGER_CALL")).toBe(false);
    expect(box.app.game!.calls).toBeUndefined();
    stop();
  });
});

describe("Round 15 review: the owner's own rules stay out of the challenge and a career", () => {
  it("SET_SPECIAL, EMERGENCY_ORDER and MANAGER_CALL are dropped in a daily challenge and a career, kept in an owner game", () => {
    const base = corpusApp();
    const dish = base.game!.menu.find((m) => m.active)!.dishId;
    const ing = content.ingredients[0]!.id;
    const owner = appReducer(base, { type: "command", cmd: { type: "SET_SPECIAL", dishId: dish } });
    expect(owner.game!.special?.dishId).toBe(dish);
    const ch: AppState = { ...base, meta: { ...base.meta, challenge: { date: "2026-11-15", template: "rush", goal: 1, v: 1 } as never } };
    for (const cmd of [{ type: "SET_SPECIAL", dishId: dish }, { type: "EMERGENCY_ORDER", ingredientId: ing, qty: 5 }] as const) {
      expect(appReducer(ch, { type: "command", cmd }).game).toBe(ch.game);
    }
    let svc = appReducer(ch, { type: "command", cmd: { type: "START_SERVICE" } });
    for (let i = 0; i < 30; i++) svc = appReducer(svc, { type: "ticks", n: 1 });
    expect(appReducer(svc, { type: "command", cmd: { type: "MANAGER_CALL", call: "push" } }).game!.calls).toBeUndefined();
    const career: AppState = { ...base, meta: { ...base.meta, mode: "career" } };
    expect(appReducer(career, { type: "command", cmd: { type: "SET_SPECIAL", dishId: dish } }).game).toBe(career.game);
  });

  it("the Service screen hides the calls in a challenge or a career (source)", () => {
    const s = src("screens/Service.tsx");
    expect(s).toMatch(/const noCalls = !!watch \|\| !!app\.meta\.challenge \|\| app\.meta\.mode === "career"/);
    expect(s).not.toMatch(/!watch && <CallsPanel/);
  });
});

describe("Round 15 review: D × E", () => {
  it("the visit card's count can't claim more than the book holds", () => {
    expect(MAX_MILESTONES).toBe(MILESTONES.length);
  });
  it("the share card passes the book's count and notes the share; co-op notes the day on both sides (source)", () => {
    const card = src("screens/VisitShareCard.tsx");
    expect(card.match(/share\(l, game, \{ brand: shareBrand\(game, brand\), milestones \}\)/g)).toHaveLength(2);
    expect(card.match(/noteFriendMoment\("share"\)/g)).toHaveLength(2);
    expect(src("screens/planning/RestaurantTab.tsx")).toMatch(/milestones=\{meta\?\.milestones && !meta\.challenge \? Object\.keys\(meta\.milestones\.got\)\.length : undefined\}/);
    expect(src("screens/CoopShiftDock.tsx")).toMatch(/noteFriendMoment\("coop"\)/);
    expect(src("screens/CoopShiftGuest.tsx")).toMatch(/noteFriendMoment\("coop"\)/);
  });
});

describe("Round 15 review: nicknames are chosen, never typed", () => {
  it("only the fixed list reads back; every name fits", () => {
    for (const n of NICKS) { expect(cleanNick(n)).toBe(n); expect(Array.from(n).length).toBeLessThanOrEqual(16); expect(n).toMatch(/^\p{Lu}\p{Ll}+$/u); }
    expect(new Set(NICKS).size).toBe(NICKS.length);
    for (const bad of ["Sam2", "sam", "Meet me 5pm", "07700900123", "Bob<b>", "Alice ", " Carol"]) expect(cleanNick(bad)).toBe(bad.trim() === "Alice" || bad.trim() === "Carol" ? bad.trim() : "");
  });
  it("no screen has a text box for a nickname (source)", () => {
    for (const f of ["screens/VisitFriend.tsx", "screens/ChallengeBoard.tsx", "screens/VisitShareCard.tsx"]) {
      const s = src(f);
      expect(s, f).toMatch(/<NickSelect /);
      expect(s, f).not.toMatch(/nickInput\(/);
    }
  });
});

describe("Round 15 review: D's next-up row on the Today card", () => {
  it("returns nothing on day 1, in a career or a challenge; the card renders it only when there is one (source)", () => {
    const g = corpusApp().game!;
    expect(nextMilestoneHint({ ...g, day: 0 }, initialMeta("owner"))).toBeUndefined();
    expect(nextMilestoneHint(g, { ...initialMeta("owner"), mode: "career" })).toBeUndefined();
    const card = src("components/TodayCard.tsx");
    expect(card).toMatch(/\{hint && \(/);
    expect(card).toMatch(/game\.day >= 1 \? nextMilestoneHint\(game, meta\)/);
  });
});

describe("Round 15 review: A's reload-mid-morning note", () => {
  it("a special or an emergency order changes the autosave key (saved at once); a reload keeps cash, stock and the van's count together", async () => {
    const { autosaveKey } = await import("../state/useSaves");
    const { encodeSave } = await import("../state/save");
    const base = corpusApp();
    const k0 = autosaveKey(base.game!, base.meta);
    expect(k0).not.toMatch(/:sp|:em/);
    const dish = base.game!.menu.find((m) => m.active)!.dishId;
    const sp = appReducer(base, { type: "command", cmd: { type: "SET_SPECIAL", dishId: dish } });
    expect(autosaveKey(sp.game!, sp.meta)).not.toBe(k0);
    const ing = content.ingredients.find((i) => base.game!.menu.some((m) => content.dishes.find((d) => d.id === m.dishId)?.ingredients.some((x) => x.id === i.id)))!.id;
    const em = appReducer(sp, { type: "command", cmd: { type: "EMERGENCY_ORDER", ingredientId: ing, qty: 4 } });
    expect(em.game!.emergency?.qty).toBe(4);
    expect(autosaveKey(em.game!, em.meta)).not.toBe(autosaveKey(sp.game!, sp.meta));
    const back = decodeSave(encodeSave(em.game!, em.meta));
    expect(back.game.cash).toBe(em.game!.cash);
    expect(back.game.emergency).toEqual(em.game!.emergency);
    const qty = (g: typeof back.game) => Object.fromEntries(g.stock.map((x) => [x.ingredientId, x.qty]));
    expect(qty(back.game)).toEqual(qty(em.game!));
  });
});

describe("Round 15 review: a forged book of firsts", () => {
  it("a book ahead of the game or naming unknown milestones is dropped with a note; rewards follow it", async () => {
    const { validateLoaded } = await import("../state/saveCheck");
    const { encodeSave } = await import("../state/save");
    const { unlocked } = await import("../lib/milestoneRewards");
    const g = corpusApp().game!;
    const memo = (got: Record<string, [number, string]>, day = g.day - 1) =>
      ({ v: 1, seed: g.seed, day, from: 0, got, c: { covers: 0, revenue: 0, open: 0, mine: 0, dish: {} }, run: { prof: 0, full: 0 }, rec: {} });
    const all = Object.fromEntries(MILESTONES.map((m) => [m.id, [g.day - 1, "x"] as [number, string]]));
    const real = validateLoaded(decodeSave(encodeSave(g, { ...initialMeta("owner"), milestones: memo({ first_night: [1, "a night"] }) as never })));
    expect(real.meta.milestones?.got.first_night).toBeDefined();
    for (const bad of [memo(all, g.day + 5), memo({ ...all, rave_night: [g.day + 30, "future"] }), memo({ made_up: [1, "x"] })]) {
      const l = validateLoaded(decodeSave(encodeSave(g, { ...initialMeta("owner"), milestones: bad as never })));
      expect(l.meta.milestones).toBeUndefined();
      expect(l.repairs?.join(" ")).toMatch(/book of firsts/);
      expect(unlocked(l.meta.milestones)).toEqual([]);
    }
    // huge strings and a million entries are refused by D's schema (dropped with the "damaged" note)
    const huge = validateLoaded(decodeSave(encodeSave(g, { ...initialMeta("owner"), milestones: memo({ first_night: [1, "y".repeat(100_000)] }) as never })));
    expect(huge.meta.milestones).toBeUndefined();
    const many = validateLoaded(decodeSave(encodeSave(g, { ...initialMeta("owner"), milestones: memo(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`m${i}`, [1, "x"]]))) as never })));
    expect(many.meta.milestones).toBeUndefined();
  });
});
