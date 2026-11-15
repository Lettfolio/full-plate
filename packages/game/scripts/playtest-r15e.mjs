/**
 * Round 15 (E): the friends' board, the owner's Shared space panel and the co-op day's "seems to have gone", against
 * the BUILT dist through the rule-enforcing mock runtime (scripts/lib/mockClaude.mjs), at 390×844 (iPhone, touch) and
 * 1024×768 (touch). Hostile players act from Node as their own accounts (the rules let them write only their own
 * documents): Mallory posts an impossible score and stuffs her marker; Viv is a Viewer.
 *
 *   node scripts/playtest-r15e.mjs     (FP_SHOTS for the screenshots; FP_URL to use a running preview)
 */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contextFor, genSaves, loadPlaywright, parseViewports, SAVES, startPreview } from "./lib/harness.mjs";
import { createMockStore, installMockClaude } from "./lib/mockClaude.mjs";

const OUT = process.env.FP_SHOTS ?? join(process.cwd(), "playtest-shots");
mkdirSync(OUT, { recursive: true });
genSaves();
const { chromium } = loadPlaywright();
const { url, stop } = await startPreview();
const browser = await chromium.launch();
const errors = [];
const log = (...a) => console.log(...a);
let n = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await wait(120); } return false; };
const check = (ok, what) => { log(ok ? "  ok  " : "  FAIL", what); if (!ok) errors.push(`check failed: ${what}`); };
const TODAY = new Date().toISOString().slice(0, 10);
const CV = 2;

async function player(store, vp, uid, level) {
  const ctx = await browser.newContext(contextFor(vp, { deviceScaleFactor: 1, hasTouch: true }));
  if (store) await installMockClaude(ctx, store, { uid, level });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${vp.width}x${vp.height} ${uid}: ${String(e)}`));
  return { ctx, page };
}
const shot = async (page, vp, name) => { const f = join(OUT, `${String(++n).padStart(2, "0")}-${vp.width}x${vp.height}-${name}.png`); await page.screenshot({ path: f, fullPage: false }); log("  shot", f); };
async function boot(page, { save, best } = {}) {
  await page.goto(url);
  await page.evaluate((o) => {
    localStorage.clear();
    localStorage.setItem("full-plate:settings:v1", JSON.stringify({ autoPause: false, defaultSpeed: 4, speedPicked: true }));
    if (o.save) localStorage.setItem("full-plate:save:v1", o.save);
    if (o.best) localStorage.setItem("full-plate:challenge:v1:best", JSON.stringify({ [o.best.date]: o.best }));
  }, { save, best });
  await page.reload(); await page.waitForTimeout(700);
}
const noSideways = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
/** Every visible button and input in `sel` at least 44 px tall and wide (touch targets). */
const targets = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} input`)].filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30)]; }).filter(([w, h]) => w < 44 || h < 44), sel);

/** The header's Settings button (on a phone it sits in the header's More sheet: open that first, as she would). */
async function openSettings(page) {
  const more = page.locator(".status__morebtn");
  if (await more.count() && await more.first().isVisible()) { await more.first().click(); await page.waitForTimeout(250); }
  await page.locator('button[aria-label="Settings"]:visible').first().click();
}
const ownerSave = readFileSync(join(SAVES, "owner-planning.json"), "utf8");
try {
  for (const vp of parseViewports(process.env.FP_VIEWPORTS ?? "390x844m,1024x768")) {
    log(`\n== ${vp.width}×${vp.height}${vp.phone ? " (phone)" : ""} ==`);
    const store = createMockStore({ latencyMs: 25 });
    // friends who already played today (from Node, each as themselves)
    const row = (s, f = 87) => ({ [TODAY]: { s, f, c: CV } });
    await store.as("u_bob").set("fpb/u_bob", { kind: "fp-board", v: 1, nick: "Bob", d: row(1820) });
    await store.as("u_cat").set("fpb/u_cat", { kind: "fp-board", v: 1, nick: "Cat", d: { [TODAY]: { s: 2450, f: 87, c: CV, m: 1 } } });
    // Mallory: an impossible score, a stuffed marker (200 kB), and a board document padded past its cap
    await store.as("u_mallory").set("fpb/u_mallory", { kind: "fp-board", v: 1, nick: "Omar", d: row(131071) });
    await store.as("u_mallory").set("fps/u_mallory", { kind: "fp-pub", v: 2, pad: "x".repeat(200_000) });
    await store.as("u_mal2").set("fpb/u_mal2", { kind: "fp-board", v: 1, nick: "Padded", d: row(10), pad: "y".repeat(30_000) });
    // and Mallory can't touch Bob's row; Viv (a Viewer) can't post at all
    try { await store.as("u_mallory").set("fpb/u_bob", { kind: "fp-board", v: 1, nick: "Bob", d: row(1) }); check(false, "Mallory rewrote Bob's row"); } catch { check(true, "Mallory can't rewrite Bob's row"); }
    try { await store.as("u_viv", "view").set("fpb/u_viv", { kind: "fp-board", v: 1, nick: "Viv", d: row(5) }); check(false, "a Viewer posted"); } catch { check(true, "a Viewer can't post"); }

    log("1. the board on today's challenge");
    const A = await player(store, vp, "u_alice");
    const a = A.page;
    await boot(a, { best: { date: TODAY, score: 2100, template: "rescue", met: true, v: CV, fp: 87 } });
    await a.getByRole("button", { name: "Today's challenge" }).click();
    const board = a.getByTestId("challenge-board");
    await board.waitFor();
    const listText = async () => (await board.locator(".challenge__boardlist").allInnerTexts()).join("\n"); // R15 review: the nickname <select> lists every name too
    check(await until(async () => /Cat/.test(await listText()) && /Bob/.test(await listText())), "Bob and Cat are on the board");
    check(/What each friend's game reported/.test(await board.innerText()), "the honest label is there");
    check(!/Omar|Padded/.test(await listText()), "Mallory's impossible score and the padded document are left out");
    check(/1 score left out/.test(await board.innerText()), "the left-out count says so");
    await board.scrollIntoViewIfNeeded();
    await shot(a, vp, "board-before-join");
    await board.getByLabel(/Your nickname/).selectOption("Alice");
    await board.getByRole("button", { name: "Join the board" }).click();
    check(await until(async () => /Alice \(you\)/.test(await board.innerText())), "Alice joins and her best goes up");
    check(store.docs.get("fpb/u_alice")?.d?.[TODAY]?.s === 2100, "her row in the db is her own best");
    const order = (await board.locator(".challenge__boardlist li").allInnerTexts()).map((t) => t.split("\n")[0]);
    check(order[0]?.startsWith("Cat") && order[1]?.startsWith("Alice") && order[2]?.startsWith("Bob"), `ranked best first (${order.join(", ")})`);
    await board.getByRole("button", { name: "The day before" }).click();
    check(await until(async () => /Nobody's on the board for that day/.test(await board.innerText())), "yesterday is empty");
    await board.getByRole("button", { name: "The day after" }).click();
    check(await noSideways(a), "no sideways scroll on the challenge screen");
    const small = await targets(a, '[data-testid="challenge-board"]');
    check(small.length === 0, `board controls ≥ 44 px (${JSON.stringify(small)})`);
    await board.scrollIntoViewIfNeeded();
    await shot(a, vp, "board-joined");
    // a reload keeps her on the board and posts nothing new (same best)
    const sets0 = store.stats.set;
    await a.reload(); await a.waitForTimeout(500);
    await a.getByRole("button", { name: "Today's challenge" }).click();
    await a.getByTestId("challenge-board").waitFor();
    check(await until(async () => /You're on the board as/.test(await a.getByTestId("challenge-board").innerText())), "still on the board after a reload");
    check(store.stats.set === sets0, "a reload with the same best writes nothing");
    // Leave takes her row off
    await a.getByTestId("challenge-board").getByRole("button", { name: "Leave the board" }).click();
    await a.getByTestId("challenge-board").getByRole("button", { name: "Yes, take me off" }).click();
    check(await until(async () => !store.docs.has("fpb/u_alice")), "Leave deletes her board document");
    await A.ctx.close();

    log("2. the owner's Shared space");
    const O = await player(store, vp, "u_owner", "owner");
    const o = O.page;
    await boot(o, { save: ownerSave });
    await o.getByRole("button", { name: /^Continue/ }).first().click(); await o.waitForTimeout(800);
    await openSettings(o);
    const spaceRow = o.locator(".sharedspace");
    check(await until(async () => await spaceRow.count() > 0), "Settings shows Shared space to the artifact's owner");
    await spaceRow.getByRole("button", { name: "Look at what friends have stored" }).click();
    const panel = o.getByTestId("shared-space");
    await panel.waitFor();
    check(await until(async () => /Omar/.test(await panel.innerText())), "the panel lists Mallory by her nickname (Omar: R15 review, names come from the list)");
    check(/too big/.test(await panel.innerText()), "her stuffed marker is flagged too big");
    await panel.scrollIntoViewIfNeeded();
    await shot(o, vp, "shared-space-panel");
    await panel.getByRole("button", { name: "Remove Omar's documents" }).click();
    await panel.getByRole("button", { name: "Yes, remove" }).click();
    check(await until(async () => !store.docs.has("fps/u_mallory") && !store.docs.has("fpb/u_mallory")), "Remove deletes Mallory's marker and board row");
    check(await until(async () => !/Omar/.test(await panel.innerText())), "she's gone from the list");
    check(store.docs.has("fpb/u_bob") && store.docs.has("fpb/u_cat"), "everyone else's documents are untouched");
    check(await noSideways(o), "no sideways scroll with the panel open");
    await shot(o, vp, "shared-space-removed");
    await O.ctx.close();

    log("3. a Contributor sees no Shared space; a Pages build shows no board");
    const B = await player(store, vp, "u_bob");
    await boot(B.page, { save: ownerSave });
    await B.page.getByRole("button", { name: /^Continue/ }).first().click(); await B.page.waitForTimeout(800);
    await openSettings(B.page);
    await B.page.waitForTimeout(800);
    check(await B.page.locator(".sharedspace").count() === 0, "no Shared space row for a Contributor");
    await B.ctx.close();
    const P = await player(null, vp, "pages");
    await boot(P.page);
    await P.page.getByRole("button", { name: "Today's challenge" }).click();
    await P.page.locator(".challenge__tops").waitFor();
    await P.page.waitForTimeout(600);
    check(await P.page.getByTestId("challenge-board").count() === 0, "no board without the Claude link (GitHub Pages)");
    await P.ctx.close();

    if (!vp.phone) {
      log("4. co-op: the host closes the tab; the guest is told the host seems to have gone");
      const H = await player(store, vp, "u_alice"), G = await player(store, vp, "u_bob");
      const h = H.page, g = G.page;
      await boot(h, { save: ownerSave });
      await h.getByRole("button", { name: /^Continue/ }).first().click(); await h.waitForTimeout(800);
      await h.getByRole("tab", { name: /^Restaurant/ }).click();
      await h.locator(".visitcard").getByLabel("Your nickname").selectOption("Alice");
      await h.getByRole("button", { name: "Invite a friend" }).click();
      await h.locator(".coopdock .visitcode").waitFor();
      const code = (await h.locator(".coopdock .visitcode").innerText()).trim();
      await boot(g);
      await g.getByRole("button", { name: /Visit a friend/ }).click();
      await g.getByLabel("Friend's code").fill(code);
      await g.getByLabel(/Your nickname/).selectOption("Bob");
      await g.getByRole("button", { name: "Go" }).click();
      await g.locator(".coopguest").waitFor();
      check(await until(async () => /with Bob/.test(await h.locator(".coopdock").innerText())), "the host sees Bob");
      await H.ctx.close(); // the host's tab goes, without ending the day
      const t0 = Date.now();
      check(await until(async () => await g.getByTestId("coop-host-gone").count() > 0, 120_000), "the guest is told Alice seems to have gone");
      log(`  told after ${Math.round((Date.now() - t0) / 1000)} s`);
      await shot(g, vp, "guest-host-gone");
      await g.getByRole("button", { name: "Keep waiting" }).click();
      check(await g.getByTestId("coop-host-gone").count() === 0, "Keep waiting puts it away");
      await G.ctx.close();
    }
  }
} catch (e) {
  errors.push(String(e?.stack ?? e));
} finally {
  await browser.close();
  stop();
}
log(errors.length ? `\n${errors.length} problem(s):\n${errors.join("\n")}` : "\nall good: 0 page errors, every check passed");
process.exit(errors.length ? 1 : 0);
