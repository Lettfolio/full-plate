/**
 * Round 15 (E): the friends' challenge board (fpb/<uid>, a new access rule), limits inside one's own shared space and
 * the owner's Shared space panel, and the remaining co-op gaps (the host seems to have gone, a share deleted on another
 * device, the live pin failing closed, `guest: true` senders). Every store here ENFORCES the published rules
 * (scripts/lib/dbRules.ts); the attackers are a hostile Contributor (Mallory) and a hostile Viewer (Viv).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { GameState } from "@full-plate/sim-core";
import { applyCommand, content, newGame } from "../sim";
import {
  buildSnapshot, checkSnapshot, codeOwners, gameKey, leaveReview, listReviews, MARKERS_MS, newCode, openShare, readMe, setLinkForTests, share, slowKey, snapPath, type SDb,
} from "../state/share";
import { known } from "../lib/visit";
import { CAPS, capWrite, refused, sizeOf, stats as limitStats } from "../lib/coop/limits";
import { DocWriter, hostStart } from "../lib/coop/session";
import { guestDoc, guestPath, hostDoc, hostPath, type HostDoc } from "../lib/coop/protocol";
import { setRoomForTests } from "../lib/coop/room";
import { HOST_GONE_MS, LiveGuest, LiveHost, tagOf, TOPIC, UNVOUCHED_LIMIT, decodeBase, encodeBase, encodeFloor, type RoomMsg } from "../lib/coop/realtime";
import { removePlayer, surveySpace } from "../lib/coop/space";
import { forgetByName, forgetSlotSocial } from "../lib/socialLife";
import {
  BOARD_DAYS, boardPath, ceilingFor, checkBoardDoc, LOOSE_CEILING, mergedBody, postBests, readBoard, resetBoardSession, retryPending, rowsFor, windowDates, hasPending,
} from "../lib/challengeBoard";
import { CHALLENGE_VERSION, type Best } from "../lib/challenge";
import { ChallengeBoard } from "../screens/ChallengeBoard";
import { SharedSpaceRow } from "../screens/SharedSpace";
import { CoopShiftGuest, HOST_GONE_DAY_MS } from "../screens/CoopShiftGuest";
import { CAPABILITIES, checkRules, DB_RULES, required, type Level } from "../../scripts/lib/dbRules";
import { RuleDb, flush } from "./ruleDb";
import { appReducer, type AppState } from "../state/gameReducer";
import { decodeSave, encodeSave } from "../state/save";
import { encodeSaveFile } from "../state/saveFiles";
import { loadedApp } from "./fixtures/corpus/playDay";
import { initialMeta } from "../state/paths";

const TODAY = "2026-11-14";
const NOW = Date.UTC(2026, 10, 14, 12);
beforeEach(() => { resetBoardSession(); });
afterEach(() => { cleanup(); setLinkForTests(null); setRoomForTests(null); localStorage.clear(); vi.useRealTimers(); delete (window as { claude?: unknown }).claude; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await flush(); }); };
const L = (d: RuleDb) => ({ db: d as SDb, uid: d.uid });
const linkAs = (db: RuleDb) => setLinkForTests(async () => ({ db, uid: db.uid }));
const best = (date: string, score: number, fp = 42, met = false): Best => ({ date, score, fp, met, template: "rescue", v: CHALLENGE_VERSION });

function planningGame(name = "Chez Test", seed = 4242): GameState {
  let g = newGame(content, { type: "NEW_GAME", seed, districtId: content.districts[0]!.id, restaurantName: name, difficulty: "normal" });
  for (const d of content.dishes.filter((x) => !x.id.startsWith("ff_") && !x.id.startsWith("fd_")).slice(0, 3)) g = applyCommand(content, g, { type: "ADD_MENU_ITEM", dishId: d.id, price: d.suggestedPrice }).state;
  return g;
}

describe("the board's rule (fpb) and the declaration", () => {
  it("fpb/{self}: each player writes only their own board document; the artifact's owner can tidy; a Viewer writes nothing", () => {
    expect(checkRules(DB_RULES)).toEqual([]);
    expect(CAPABILITIES.db.rules.filter((r) => r.path.startsWith("fpb"))).toEqual([{ path: "fpb", read: "view", write: "owner" }, { path: "fpb/{self}", read: "view", write: "interact" }]);
    const can = (level: Level, uid: string, path: string) => { const r = required(DB_RULES, path, uid); const ok = (n: string) => n !== "self" && ["view", "interact", "admin", "owner"].indexOf(level) >= ["view", "interact", "admin", "owner"].indexOf(n); return `${ok(r.read) ? "r" : "-"}${ok(r.write) ? "w" : "-"}`; };
    expect((["view", "interact", "admin", "owner"] as Level[]).map((lv) => [can(lv, "u_a", "fpb/u_a"), can(lv, "u_b", "fpb/u_a")])).toEqual([["r-", "r-"], ["rw", "r-"], ["rw", "r-"], ["rw", "rw"]]);
  });
  it("Mallory can't write or delete Alice's board row, and Viv can't post at all", async () => {
    const db = RuleDb.create("u_alice");
    expect(await postBests(L(db), "Alice", TODAY, [best(TODAY, 2000)])).toBe("posted");
    await expect(db.as("u_mallory").doc(boardPath("u_alice")).set({ kind: "fp-board", v: 1, nick: "Alice", d: { [TODAY]: { s: 1, f: 42, c: 2 } } })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(db.as("u_mallory").doc(boardPath("u_alice")).delete()).rejects.toMatchObject({ code: "invalid_argument" });
    resetBoardSession();
    expect(await postBests(L(db.as("u_viv", "view")), "Viv", TODAY, [best(TODAY, 100)])).toBe("refused");
    expect(hasPending()).toBe(false); // a refusal isn't retried
    expect(db.paths("fpb/")).toEqual(["fpb/u_alice"]);
  });
});

describe("posting: one row per person per day, today and the seven before", () => {
  it("a better score replaces the day's; a worse one changes nothing (no write); old days drop out", async () => {
    const db = RuleDb.create("u_alice");
    const old = windowDates(TODAY).at(-1)!;
    expect(await postBests(L(db), "Alice", TODAY, [best(TODAY, 1000), best(old, 500)])).toBe("posted");
    const w0 = db.writes;
    expect(await postBests(L(db), "Alice", TODAY, [best(TODAY, 900)])).toBe("same");
    expect(db.writes).toBe(w0);
    expect(await postBests(L(db), "Alice", TODAY, [best(TODAY, 1500, 42, true)])).toBe("posted");
    const doc = checkBoardDoc("u_alice", db.docs.get(boardPath("u_alice")))!;
    expect(Object.keys(doc.d).sort()).toEqual([old, TODAY].sort());
    expect(doc.d[TODAY]).toEqual({ s: 1500, f: 42, c: CHALLENGE_VERSION, m: true });
    // a day later, the oldest day is out of the window and goes on the next write
    const tomorrow = "2026-11-15";
    expect(await postBests(L(db), "Alice", tomorrow, [best(tomorrow, 10)])).toBe("posted");
    expect(Object.keys(checkBoardDoc("u_alice", db.docs.get(boardPath("u_alice")))!.d).sort()).toEqual([TODAY, tomorrow]);
    expect(BOARD_DAYS).toBe(8);
  });
  it("mergedBody never holds more than 8 days or another version's entry", () => {
    const mine = { id: "u_a", nick: "A", d: { "2020-01-01": { s: 5, f: 1, c: 2, m: false }, [TODAY]: { s: 5, f: 1, c: 1, m: false } } };
    const body = mergedBody(mine, windowDates(TODAY).map((d) => best(d, 7)), "A", TODAY) as { d: Record<string, { c: number }> };
    expect(Object.keys(body.d)).toHaveLength(8);
    expect(Object.values(body.d).every((e) => e.c === CHALLENGE_VERSION)).toBe(true);
    expect(sizeOf(body)).toBeLessThan(CAPS.board);
  });
});

describe("reading: impossible scores refused, honestly labelled", () => {
  const seed = async () => {
    const db = RuleDb.create("u_alice");
    await postBests(L(db), "Alice", TODAY, [best(TODAY, 2400, 42, true)]); resetBoardSession();
    await postBests(L(db.as("u_bob")), "Bob", TODAY, [best(TODAY, 1800)]); resetBoardSession();
    const put = (uid: string, d: Record<string, unknown>, nick = uid) => db.as(uid).doc(boardPath(uid)).set({ kind: "fp-board", v: 1, nick, d });
    await put("u_mallory", { [TODAY]: { s: 131_071, f: 42, c: CHALLENGE_VERSION } }, "Mallory"); // over any day's ceiling
    await put("u_old", { [TODAY]: { s: 2000, f: 42, c: 1 } }); // another scenario version
    await put("u_other", { [TODAY]: { s: 2100, f: 7, c: CHALLENGE_VERSION } }); // a different build's restaurant
    await put("u_nine", Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`2026-11-0${i + 1}`, { s: 1, f: 42, c: 2 }]))); // more days than kept
    await db.as("u_big").doc(boardPath("u_big")).set({ kind: "fp-board", v: 1, nick: "Big", d: { [TODAY]: { s: 10, f: 42, c: 2 } }, pad: "x".repeat(40_000) });
    return db;
  };
  it("the ceiling, the version and the fingerprint are checked; oversized and malformed documents are left out", async () => {
    const db = await seed();
    const docs = await readBoard(L(db));
    expect(docs.map((d) => d.id).sort()).toEqual(["u_alice", "u_bob", "u_mallory", "u_old", "u_other"]);
    expect(refused(db, "fpb/u_big")).toBe("big");
    expect(refused(db, "fpb/u_nine")).toBe("bad");
    const day = rowsFor(docs, TODAY, "u_alice", { myFp: 42, ceiling: 5000 });
    expect(day.rows.map((r) => [r.nick, r.score, r.me])).toEqual([["Alice", 2400, true], ["Bob", 1800, false]]);
    expect(day.refused).toEqual({ ceiling: 1, version: 1, build: 1 });
    // without my own fingerprint for the day (I haven't played it), only what can't be real is left out
    expect(rowsFor(docs, TODAY, "u_alice", { ceiling: 5000 }).rows).toHaveLength(3);
    expect(ceilingFor("2026-11-01")).toBe(LOOSE_CEILING);
  });
  it("a refused document is not parsed again this page session", async () => {
    const db = await seed();
    await readBoard(L(db));
    const before = limitStats.skipped;
    await readBoard(L(db));
    expect(limitStats.skipped - before).toBe(2); // u_big and u_nine, skipped without a look
  });
  it("the screen: the honest label, the rows, the left-out count; Join posts my best; Leave takes it off", async () => {
    const db = await seed();
    localStorage.setItem("full-plate:board:v1:ceil", JSON.stringify({ [TODAY]: 5000 }));
    localStorage.setItem("full-plate:challenge:v1:best", JSON.stringify({ [TODAY]: best(TODAY, 2600, 42) }));
    linkAs(db.as("u_carol"));
    render(<ChallengeBoard today={TODAY} />);
    await settle();
    expect(screen.getByText(/What each friend's game reported/)).toBeTruthy();
    expect(screen.getByText(/^Alice/, { selector: "span.challenge__lname" }).textContent).toBe("Alice ✓");
    // Carol's own best today has fingerprint 42: the over-ceiling, old-version and other-build rows are left out
    expect(screen.getByTestId("board-left-out").textContent).toMatch(/^3 scores left out/);
    expect(screen.queryByText(/^Mallory/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Your nickname/), { target: { value: "Carol" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Join the board" })); });
    await settle();
    expect(screen.getByText(/Carol/, { selector: "span.challenge__lname" }).textContent).toBe("Carol (you)");
    expect(db.paths("fpb/")).toContain("fpb/u_carol");
    fireEvent.click(screen.getByRole("button", { name: "Leave the board" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Yes, take me off" })); });
    await settle();
    expect(db.paths("fpb/")).not.toContain("fpb/u_carol");
  });
  it("no db (GitHub Pages) or signed out: no board at all", async () => {
    for (const off of ["none", "signed-out"] as const) {
      setLinkForTests(async () => ({ off }));
      const { container } = render(<ChallengeBoard today={TODAY} />);
      await settle();
      expect(container.innerHTML).toBe("");
      cleanup();
    }
  });
});

describe("offline: the post is queued once, retried once (no storm)", () => {
  it("unavailable → queued; the next open retries once; only an 'online' event earns another try", async () => {
    const real = RuleDb.create("u_alice");
    let down = true;
    let sets = 0;
    const flakyDb: SDb = {
      collection: (p) => real.collection(p),
      doc: (p) => { const d = real.doc(p); return { ...d, set: async (b) => { sets++; if (down) throw { code: "unavailable" }; return d.set(b); } }; },
    };
    const flaky = { db: flakyDb, uid: "u_alice" };
    expect(await postBests(flaky, "Alice", TODAY, [best(TODAY, 1200)])).toBe("queued");
    expect(hasPending()).toBe(true);
    expect(await retryPending(flaky, "Alice", TODAY)).toBe("queued");
    expect(retryPending(flaky, "Alice", TODAY)).toBeNull(); // one retry a page session
    expect(sets).toBe(2);
    down = false;
    expect(await retryPending(flaky, "Alice", TODAY, true)).toBe("posted"); // back online
    expect(hasPending()).toBe(false);
    expect(checkBoardDoc("u_alice", real.docs.get(boardPath("u_alice")))!.d[TODAY]!.s).toBe(1200);
  });
  it("reading the board offline gives up after 10 s with a line, not a spinner forever", async () => {
    const never = { collection: () => ({ limit: () => ({ get: () => new Promise(() => {}) }) }) } as unknown as SDb;
    vi.useFakeTimers();
    const p = readBoard({ db: never });
    vi.advanceTimersByTime(10_001);
    await expect(p).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("limits inside one's own shared space", () => {
  it("a 200 KiB 'I share' marker is never taken for an owner, and the marker list isn't re-read on every lookup", async () => {
    const db = RuleDb.create("u_alice");
    const g = planningGame();
    const code = await share(L(db), g);
    // Mallory stuffs her own marker (the rules let her) and writes a look-alike snapshot under her id
    await db.as("u_mallory").doc("fps/u_mallory").set({ kind: "fp-pub", v: 2, pad: "x".repeat(200_000) });
    const bob = db.as("u_bob");
    const lists0 = bob.core.stats.list;
    expect((await codeOwners(bob, "fps", code, NOW))).toEqual(["u_alice"]);
    expect(refused(bob, "fps/u_mallory")).toBe("big");
    expect((await codeOwners(bob, "fps", code, NOW + 1000))).toEqual(["u_alice"]);
    expect(bob.core.stats.list - lists0).toBe(1); // cached
    expect(await codeOwners(bob, "fps", code, NOW + MARKERS_MS + 1)).toEqual(["u_alice"]);
    expect(bob.core.stats.list - lists0).toBe(2); // read again only once it is stale
    const opened = await openShare(L(bob), code, known);
    expect("snap" in opened && opened.ownerId).toBe("u_alice");
  });
  it("an oversized snapshot is refused once and not fetched again", async () => {
    const db = RuleDb.create("u_mallory");
    const code = newCode("u_mallory");
    await db.doc("fps/u_mallory").set({ kind: "fp-pub", v: 2 });
    await db.doc(snapPath("u_mallory", code)).set({ ...buildSnapshot(planningGame()), pad: "y".repeat(100_000) });
    const bob = db.as("u_bob");
    expect(await openShare(L(bob), code, known)).toEqual({ missing: true });
    const gets = limitStats.gets;
    expect(await openShare(L(bob), code, known)).toEqual({ missing: true });
    expect(limitStats.gets).toBe(gets); // skipped: not downloaded again
  });
  it("a reviews document stuffed with 5,000 keys (or over its cap) is refused whole; honest ones are untouched", async () => {
    const db = RuleDb.create("u_alice");
    const code = await share(L(db), planningGame());
    expect(await leaveReview(L(db.as("u_bob")), code, { stars: 5, picks: ["food"], nick: "Bob" })).toBe("sent");
    const key = slowKey("r", code);
    const k = [key, ...Array.from({ length: 4999 }, (_, i) => `r${i.toString(16).padStart(32, "0")}`)];
    await db.as("u_mallory").doc("fpr/u_mallory").set({ kind: "fp-visits", v: 2, k, r: { [key]: { stars: 1, picks: [], nick: "Bob", date: TODAY } } });
    const s = await db.collection("fpr").where("k", "array-contains", key).get();
    expect(listReviews(s.docs, code, "u_alice", [], NOW, db).map((r) => r.nick)).toEqual(["Bob"]);
    expect(refused(db, "fpr/u_mallory")).toBe("big");
  });
  it("the game itself never writes past a cap: a host body over 32 kB isn't sent", async () => {
    const db = RuleDb.create("u_host");
    const code = newCode("u_host");
    const fails: string[] = [];
    const w = new DocWriter<HostDoc>(db, hostPath("u_host", code), hostDoc({ nick: "H", createdAt: NOW }), (c) => fails.push(c));
    await w.patch({ nick: "x".repeat(40_000) });
    expect(w.failed).toBe("too_big");
    expect(db.docs.has(hostPath("u_host", code))).toBe(false);
    expect(() => capWrite("snap", { pad: "z".repeat(CAPS.snap) })).toThrow();
  });
  it("a player hosts at most two co-op days at once: a third ends the oldest", async () => {
    const db = RuleDb.create("u_host");
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) codes.push((await hostStart(L(db), "H", NOW + i)).code);
    const hostDocs = db.paths("fpc/u_host/").filter((p) => p.endsWith("/host"));
    expect(hostDocs).toHaveLength(2);
    expect(hostDocs).not.toContain(hostPath("u_host", codes[0]!));
  });
});

describe("the owner's Shared space panel", () => {
  async function filled() {
    const db = RuleDb.create("u_alice");
    await share(L(db), planningGame());
    await postBests(L(db), "Alice", TODAY, [best(TODAY, 1000)]); resetBoardSession();
    await db.as("u_mallory").doc("fps/u_mallory").set({ kind: "fp-pub", v: 2, pad: "x".repeat(50_000) });
    await db.as("u_mallory").doc("fpb/u_mallory").set({ kind: "nonsense" });
    return db;
  }
  it("lists each player's documents with sizes, flags the stuffed ones first, and only the owner can remove them", async () => {
    const db = await filled();
    const owner = db.as("u_owner", "owner");
    const players = await surveySpace(L(owner));
    expect(players.map((p) => [p.id, p.flagged])).toEqual([["u_mallory", true], ["u_alice", false]]);
    expect(players[1]!.nick).toBe("Alice");
    expect(players[0]!.docs.map((d) => [d.path, d.ok])).toEqual([["fps/u_mallory", false], ["fpb/u_mallory", false]]);
    // a Contributor (even Alice) can't remove someone else's; the owner can
    expect(await removePlayer(L(db.as("u_alice")), players[0]!)).toEqual({ removed: 0, refused: 2 });
    expect(await removePlayer(L(owner), players[0]!)).toEqual({ removed: 2, refused: 0 });
    expect(db.paths("fps/u_mallory")).toEqual([]);
    expect(db.paths("fpb/")).toEqual(["fpb/u_alice"]);
  });
  it("Settings shows the row only to the artifact's own owner (never on GitHub Pages)", async () => {
    const mount = async (isOwner: boolean | null) => {
      if (isOwner === null) delete (window as { claude?: unknown }).claude;
      else (window as { claude?: unknown }).claude = { use: async (n: string) => (n === "user" ? { isOwner: async () => isOwner } : null) };
      const r = render(<SharedSpaceRow />);
      await settle();
      const shown = !!screen.queryByText(/Shared space/);
      r.unmount();
      return shown;
    };
    expect(await mount(null)).toBe(false);
    expect(await mount(false)).toBe(false);
    expect(await mount(true)).toBe(true);
  });
});

describe("co-op: the host seems to have gone (turn-based day)", () => {
  it("nothing from the host's document for 75 s: the guest is told, and can keep waiting or leave", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
    const db = RuleDb.create("u_host");
    const code = newCode("u_host");
    const h = hostDoc({ nick: "Hana", createdAt: Date.now() });
    await db.doc(hostPath("u_host", code)).set(h as unknown as Record<string, unknown>);
    const guest = db.as("u_bob");
    const writer = new DocWriter(guest, guestPath("u_bob", code), guestDoc({ nick: "Bob", joinedAt: Date.now() }));
    await writer.patch({});
    setRoomForTests(async () => null);
    render(<CoopShiftGuest db={guest} uid="u_bob" hostId="u_host" code={code} first={h} writer={writer} onExit={() => {}} />);
    await settle();
    expect(screen.queryByTestId("coop-host-gone")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(HOST_GONE_DAY_MS + 16_000); });
    expect(screen.getByTestId("coop-host-gone").textContent).toMatch(/Hana seems to have gone/);
    fireEvent.click(screen.getByRole("button", { name: "Keep waiting" }));
    expect(screen.queryByTestId("coop-host-gone")).toBeNull();
    // a heartbeat from the host clears it for good
    await act(async () => { vi.advanceTimersByTime(HOST_GONE_DAY_MS - 20_000); });
    await act(async () => { await db.doc(hostPath("u_host", code)).set({ ...h, ping: { n: 5 } } as unknown as Record<string, unknown>); });
    await settle();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(screen.queryByTestId("coop-host-gone")).toBeNull();
  });
});

describe("co-op: the live pin fails closed; guests from outside the organisation", () => {
  const DIR = join(__dirname, "fixtures/corpus");
  function service(): AppState {
    const raw = gunzipSync(readFileSync(join(DIR, "r11-owner-staffed-normal-d40.json.gz"))).toString("utf8");
    let s = loadedApp(decodeSave(raw));
    for (let i = 0; i < 6 && s.game!.phase !== "planning"; i++) {
      s = s.game!.phase === "service" ? appReducer(s, { type: "skipShift" }) : s.game!.phase === "event"
        ? appReducer(s, { type: "command", cmd: { type: "RESOLVE_EVENT", choiceId: content.events.find((e) => e.id === s.game!.activeEvent?.eventId)!.choices[0]!.id } })
        : appReducer(s, { type: "nextDay" });
    }
    s = appReducer(s, { type: "command", cmd: { type: "START_SERVICE" } });
    return appReducer(s, { type: "handsOnStart", meta: { role: "chef", jumpIn: true } });
  }
  const msg = (peer: string, nonce: string, data: Record<string, unknown>, by: string | null, topic: string, guest = false): RoomMsg =>
    ({ peer, by, guest, isMe: false, sameTab: false, kind: "viewer", topic, data: { s: tagOf(nonce, peer), ...data } });

  it("host: senders nobody vouched for (by null) are never pinned, and after a few the screen is told to end live play", () => {
    const app = service();
    const nonce = "e".repeat(24);
    const host = new LiveHost({ emit: () => {}, now: () => 1000, apply: () => {}, setSimRole: () => {} }, { nonce, hostRole: "chef" });
    host.setMe("H"); host.setGame(app.game!); host.requireAccount = true;
    host.setPartner({ by: "u_friend", gen: "1" });
    for (let i = 0; i < UNVOUCHED_LIMIT - 1; i++) host.hear(msg("G", nonce, { k: "hi", role: "server" }, null, TOPIC.in));
    expect(host.partnerPeer).toBeNull();
    expect(host.failClosed).toBeNull();
    host.hear(msg("G", nonce, { k: "hi", role: "server" }, null, TOPIC.in));
    expect(host.failClosed).toBe("unvouched");
    // the Round 14 fallback ("no account named: the first tagged sender") is gone for the screens
    const h2 = new LiveHost({ emit: () => {}, now: () => 1000, apply: () => {}, setSimRole: () => {} }, { nonce, hostRole: "chef" });
    h2.setMe("H"); h2.setGame(app.game!); h2.requireAccount = true;
    h2.setPartner({ by: null, gen: "1" });
    h2.hear(msg("Z", nonce, { k: "hi", role: "server" }, "u_mallory", TOPIC.in));
    expect(h2.partnerPeer).toBeNull();
  });
  it("a guest invited from outside the organisation is pinned on the same terms as anyone: by the lobby's account, never by the flag", () => {
    const app = service();
    const nonce = "f".repeat(24);
    const host = new LiveHost({ emit: () => {}, now: () => 1000, apply: () => {}, setSimRole: () => {} }, { nonce, hostRole: "chef" });
    host.setMe("H"); host.setGame(app.game!); host.requireAccount = true;
    host.setPartner({ by: "u_ext", gen: "1" });
    host.hear(msg("X", nonce, { k: "hi", role: "server" }, null, TOPIC.in, true)); // a guest the platform gives no id
    host.hear(msg("Z", nonce, { k: "hi", role: "server" }, "u_mallory", TOPIC.in, true));
    expect(host.partnerPeer).toBeNull();
    host.hear(msg("G", nonce, { k: "hi", role: "server" }, "u_ext", TOPIC.in, true));
    expect(host.partnerPeer).toBe("G");
  });
  it("guest: the pinned host going quiet for 20 s, or their page leaving the room, reads 'gone'; hearing them again clears it", () => {
    const app = service();
    const g = app.game!;
    const nonce = "g".repeat(24);
    let now = 1000;
    const guest = new LiveGuest({ emit: () => {}, now: () => now }, { nonce, role: "server" });
    guest.setMe("G"); guest.requireAccount = true; guest.setPartner({ by: "u_host", gen: "h" });
    const base = encodeBase(g, "chef");
    guest.hear(msg("H", nonce, base, "u_host", TOPIC.st));
    guest.hear(msg("H", nonce, encodeFloor(g, decodeBase(base)!, { seq: 1, t: 1, ack: 0, rtt: null, guestOn: true }), "u_host", TOPIC.st));
    guest.pump();
    expect(guest.status.host).toBe("here");
    now += HOST_GONE_MS + 1;
    guest.pump();
    expect(guest.status.host).toBe("gone");
    guest.hear(msg("H", nonce, encodeFloor(g, decodeBase(base)!, { seq: 2, t: 2, ack: 0, rtt: null, guestOn: true }), "u_host", TOPIC.st));
    guest.pump();
    expect(guest.status.host).toBe("here");
    guest.partnerLeft("someone-else");
    expect(guest.status.host).toBe("here");
    guest.partnerLeft("H");
    expect(guest.status.host).toBe("gone");
  });
});

describe("a share deleted on another device", () => {
  it("no copy here: the account's copy names the game, and its share goes", async () => {
    const db = RuleDb.create("u_alice");
    linkAs(db);
    const g = planningGame("Far Away");
    await share(L(db), g);
    const raw = encodeSave(g, initialMeta("owner"));
    const file = await encodeSaveFile(raw, { slotId: "s1", name: "Far Away", mode: "owner", restaurantName: "Far Away", day: g.day, cash: g.cash, path: "owner", difficulty: "normal", updatedAt: new Date(NOW).toISOString() } as never, new Date(NOW).toISOString(), false);
    const store = { load: async () => null, exportFile: async () => ({ filename: "x", text: file }), list: () => [{ slotId: "s1", restaurantName: "Far Away", where: "account" }] };
    await forgetSlotSocial(store as never, "s1");
    await settle();
    expect(db.paths("fps/")).toEqual([]);
    expect(Object.keys((await readMe(L(db))).shares)).toEqual([]);
  });
  it("no copy anywhere: matched by the restaurant's name in my own record, unless two games share that name", async () => {
    const db = RuleDb.create("u_alice");
    linkAs(db);
    await share(L(db), planningGame("Only One"));
    const g2 = planningGame("Twins", 1); const g3 = planningGame("Twins", 2);
    await share(L(db), g2); await share(L(db), g3);
    expect((await readMe(L(db))).names?.[gameKey(g2)]).toBe("Twins");
    expect(await forgetByName("Twins", [])).toBe(false); // two shares of that name: can't tell which
    expect(await forgetByName("Only One", ["Only One"])).toBe(false); // another game of that name is still here
    const store = { load: async () => null, exportFile: async () => null, list: () => [{ slotId: "s9", restaurantName: "Only One" }] };
    await forgetSlotSocial(store as never, "s9");
    await settle();
    expect(Object.keys((await readMe(L(db))).shares)).toHaveLength(2);
  });
});

describe("visit: the optional milestone count", () => {
  // Round 15 review: the count is clamped to the book's size on read (MAX_MILESTONES = 47 = MILESTONES.length).
  it("a whole number travels, clamped to the book's size; anything else is dropped", () => {
    const g = planningGame();
    expect(buildSnapshot(g, NOW, undefined, 7).milestones).toBe(7);
    expect(buildSnapshot(g, NOW).milestones).toBeUndefined();
    const raw = buildSnapshot(g, NOW);
    for (const [v, want] of [[12, 12], [0, 0], [47, 47], [48, 47], [1.5, undefined], ["7", undefined], [-1, undefined], [1e6, 47], [Number.NaN, undefined]] as const) {
      expect(checkSnapshot({ ...raw, milestones: v }, known)?.milestones).toBe(want);
    }
  });
});
