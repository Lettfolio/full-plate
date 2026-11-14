/**
 * Round 15 (F): hands-on levels against the BUILT dist (a playtest build: ?autopilot= drives the package's bot).
 * A new career game (apprentice chef) → My shift → the practice kitchen: Cook at Line (the red mark and the garnish
 * start in slow motion), Bar at Head (layered pours), Serve at Line; each ends on the breakdown card. Then the real
 * shift at Trainee with the pause card. Phone upright 390×844 (touch) and tablet 1024×768 (touch).
 *
 *   node scripts/playtest-handson-r15.mjs    (FP_SHOTS for the screenshots; FP_VP=390x844m,1024x768)
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { contextFor, loadPlaywright, parseViewports, playtestDist, startPreview } from "./lib/harness.mjs";

const OUT = process.env.FP_SHOTS ?? join(process.cwd(), "playtest-shots");
mkdirSync(OUT, { recursive: true });
playtestDist();
const { chromium } = loadPlaywright();
const { url, stop } = await startPreview();
const browser = await chromium.launch();
const errors = [];
const log = (...a) => console.log(...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await wait(150); } return false; };
const check = (ok, what) => { log(ok ? "  ok  " : "  FAIL", what); if (!ok) errors.push(`check failed: ${what}`); };

for (const vp of parseViewports(process.env.FP_VP ?? "390x844m,1024x768")) {
  const tag = `${vp.width}x${vp.height}`;
  log(`— ${tag}`);
  const ctx = await browser.newContext(contextFor(vp, { deviceScaleFactor: 1, hasTouch: true }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${tag}: ${String(e)}`));
  let n = 0;
  const shot = async (name) => { const f = join(OUT, `${tag}-${String(++n).padStart(2, "0")}-${name}.png`); await page.screenshot({ path: f }); log("  shot", f); };
  await page.goto(url);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("full-plate:settings:v1", JSON.stringify({ autoPause: false, defaultSpeed: 1, speedPicked: true })); });
  await page.goto(url + "?autopilot=0.8");
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "New game" }).click(); await page.waitForTimeout(400);
  const empty = page.getByRole("button", { name: /Start in an empty slot/ }); if (await empty.count()) { await empty.click(); await page.waitForTimeout(300); }
  await page.getByRole("radio", { name: /^Apprentice chef/ }).click();
  await page.getByRole("radio", { name: /^Cosy/ }).click();
  await page.getByRole("textbox").first().fill("Mia");
  await page.getByRole("button", { name: /Start as/ }).click(); await page.waitForTimeout(1200);
  const card = page.locator(".practice-card");
  check(await until(async () => (await card.count()) > 0), "practice kitchen card on My shift");
  await card.scrollIntoViewIfNeeded();
  await shot("myshift-practice-card");

  const practise = async (job, level, name, want) => {
    await card.getByRole("button", { name: job, exact: true }).click();
    await card.getByRole("button", { name: level, exact: true }).click();
    await card.getByRole("button", { name: new RegExp(`^Practise .* at ${level}$`) }).click();
    const dlg = page.getByRole("dialog", { name: new RegExp(`Practice: ${job} at ${level}`) });
    check(await until(async () => (await dlg.count()) > 0, 15000), `${name}: practice opens`);
    // phone how-to / desk onboarding pages itself under autopilot; give it a moment
    let slow = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const st = await page.evaluate(() => window.__fpHandsOn?.state() ?? null);
      if (st?.slow && !slow) { slow = true; await shot(`${name}-slowmo-${st.slow}`); check(await page.locator(".lvl-callout").isVisible(), `${name}: first-run callout shown (${st.slow})`); }
      if (slow && st && !st.slow && Date.now() - t0 > 20000) break;
      await wait(300);
    }
    if (want) check(slow, `${name}: a new mechanic ran in slow motion`);
    const st = await page.evaluate(() => window.__fpHandsOn?.state() ?? null);
    check(st?.level !== null && st?.level !== undefined, `${name}: session at a level (${st?.level}), streak ${st?.streak}, best ${st?.best}, ${st?.points} pts`);
    await shot(`${name}-playing`);
    await page.getByRole("button", { name: /End practice/ }).click();
    const end = page.locator(".practice-end__card");
    check(await until(async () => (await end.count()) > 0), `${name}: end card`);
    const txt = await end.innerText();
    check(/What cost you/.test(txt) && /Try next time/.test(txt) && /Best streak/.test(txt), `${name}: breakdown, best streak, one thing to try`);
    await shot(`${name}-end`);
    await end.getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(400);
    check(!(await page.locator(".practice").count()), `${name}: back on My shift`);
  };
  await practise("Cook", "Line", "cook-line", true);
  await practise("Bar", "Head", "bar-head", true);
  await practise("Serve", "Line", "serve-line", false);
  // the bests table now holds the three runs
  const grid = await card.locator(".practice-card__bests").innerText();
  check((grid.match(/[★☆]{3}/g) ?? []).length >= 3, "bests table filled");
  await card.scrollIntoViewIfNeeded();
  await shot("myshift-bests");

  // the real shift at the level picked for real shifts
  await page.getByRole("button", { name: /Start my shift|Watch today/ }).first().click(); await page.waitForTimeout(1500);
  const play = page.getByRole("button", { name: /Play my shift/ });
  if (await play.count()) { await play.click(); await page.waitForTimeout(1500); }
  const anyway = page.getByRole("button", { name: "Play it upright anyway" }); if (await anyway.count()) { await anyway.click(); await page.waitForTimeout(800); }
  check(await until(async () => /^(Trainee|Line|Head) · /.test(await page.locator(".handson__kicker").innerText()), 20000), "real shift names its level");
  await page.waitForTimeout(8000);
  await page.getByRole("button", { name: /Pause/ }).first().click(); await page.waitForTimeout(300);
  check(await page.locator(".lvl-pause").isVisible(), "pause card");
  await shot("real-shift-pause");
  await page.locator(".lvl-pause").getByRole("button", { name: "Resume" }).click();
  await ctx.close();
}
await browser.close();
stop();
log(errors.length ? `\n${errors.length} problem(s):\n${errors.join("\n")}` : "\nall good, 0 page errors");
process.exit(errors.length ? 1 : 0);
