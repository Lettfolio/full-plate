/**
 * Round 15 (C): dark mode (U19), the phone's morning strip, the polish list. UI-NOTES "Round 15 — C".
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { content } from "../sim";
import { appReducer, initialAppState, type AppState } from "../state/gameReducer";
import { DEFAULT_SETTINGS, getSettings, resetSettingsCache, setSettings, adoptSettings, SETTINGS_KEY } from "../lib/settings";
import { currentTheme, onThemeChange, PAGE_COLOUR, resolveTheme } from "../lib/theme";
import { resetStorageForTests } from "../lib/storage";
import { readArt, readShiftPalette, SHIFT_LIGHT_TOKENS } from "../canvas/artPalette";
import { FLOOR_DEFAULTS, readFloorPalette } from "../canvas/floorPalette";
import { DEFAULT_PALETTE } from "@full-plate/handson/palette";
import { PHONE_ANY_QUERY, PHONE_QUERY } from "../lib/layout";
import { Service } from "../screens/Service";
import { Planning } from "../screens/Planning";

const SRC = join(__dirname, "..");
const PKG = join(SRC, "..");
const theme = readFileSync(join(SRC, "theme.css"), "utf8");
const dark = readFileSync(join(SRC, "dark.css"), "utf8");
const phone = readFileSync(join(SRC, "phone.css"), "utf8");
const boot = readFileSync(join(PKG, "public/assets/theme-boot.js"), "utf8");
const noop = () => {};

type MM = { matches: boolean; media: string; addEventListener: (t: string, f: () => void) => void; removeEventListener: () => void };
let mqListeners: (() => void)[] = [];
function mockMedia(match: (q: string) => boolean) {
  mqListeners = [];
  const mm = vi.fn((q: string): MM => ({ get matches() { return match(q); }, media: q, addEventListener: (_t, f) => { mqListeners.push(f); }, removeEventListener: noop }));
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: mm });
}
afterEach(() => { cleanup(); delete (window as { matchMedia?: unknown }).matchMedia; document.documentElement.removeAttribute("data-theme"); });
beforeEach(() => { localStorage.clear(); resetStorageForTests(); resetSettingsCache(); });

// ── colour maths ──
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
/** The dark block's own value of a token (the first `:root[data-theme="dark"] {…}` block). */
const darkBlock = /:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/.exec(dark)![1]!;
const darkTok = (n: string): string => {
  if (n.startsWith("#")) return n;
  const m = new RegExp(`--${n}:\\s*(#[0-9a-f]{6})`, "i").exec(darkBlock);
  if (!m) throw new Error(`no dark --${n}`);
  return m[1]!;
};
const lightTok = (n: string): string => new RegExp(`--${n}:\\s*(#[0-9a-f]{3,6})\\b`, "i").exec(theme)![1]!;

describe("dark theme tokens: every text/background pair the CSS uses is ≥ 4.5:1", () => {
  const surfaces = ["cream", "paper", "cream-deep", "surface-raised", "surface-inset", "tomato-wash", "basil-wash", "amber-wash", "plum-wash", "sky-wash", "cheer", "empire-wash", "stars-wash", "quiet-wash", "warn-wash", "floorplan"];
  const texts = ["ink", "ink-soft", "ink-faint", "tomato", "tomato-deep", "basil", "basil-deep", "amber-deep", "plum", "sky-deep", "sky-ink", "sky-ink-2", "sky-ink-3", "amber-ink", "amber-ink-2", "amber-ink-3", "plum-ink", "plum-ink-2"];
  const pairs: [string, string][] = surfaces.flatMap((b) => texts.map((t) => [t, b] as [string, string]));
  // text on a fill (--on-fill) and on the header band
  for (const f of ["tomato", "tomato-deep", "basil", "basil-deep", "amber", "amber-deep", "plum", "sky", "sky-deep", "star", "ink", "ink-soft"]) pairs.push(["on-fill", f]);
  pairs.push(["on-ink", "surface-ink"], ["on-ink-soft", "surface-ink"], ["#fbf4e6", "#110e0c"]);
  it.each(pairs)("%s on %s", (fg, bg) => { expect(ratio(darkTok(fg), darkTok(bg))).toBeGreaterThanOrEqual(4.5); });
  it("the focus ring and the empty star's edge are ≥ 3:1 on the page and panels (non-text)", () => {
    for (const bg of ["cream", "paper", "cream-deep"]) {
      expect(ratio(darkTok("sky-deep"), darkTok(bg))).toBeGreaterThanOrEqual(3);
      expect(ratio("#c98b1a", darkTok(bg))).toBeGreaterThanOrEqual(3);
    }
  });
  it("color-scheme follows the theme", () => {
    expect(theme).toMatch(/color-scheme: light;/);
    expect(darkBlock).toMatch(/color-scheme: dark;/);
  });
});

describe("the light theme is unchanged", () => {
  it("each Round 15 token's light value is the literal it replaced", () => {
    const was: Record<string, string> = {
      "on-fill": "#fff", "sky-ink": "#2d6788", "sky-ink-2": "#2c5f80", "sky-ink-3": "#1f5577", "amber-ink": "#8a5a0b", "amber-ink-2": "#7a4f0a", "amber-ink-3": "#6b4508",
      "plum-ink": "#6a3f7d", "plum-ink-2": "#5d3a6c", "empire-wash": "#fdf0e9", "stars-wash": "#f6eef9", "quiet-wash": "#ece6dd", "warn-wash": "#fde9e4", floorplan: "#f6ead2",
    };
    for (const [k, v] of Object.entries(was)) expect(lightTok(k)).toBe(v);
  });
  it("no dark rule applies without data-theme=dark: every selector in dark.css is keyed on it", () => {
    const sels = [...dark.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(^|\})\s*([^{}@]+)\{/g)].map((m) => m[2]!.trim()).filter(Boolean);
    expect(sels.length).toBeGreaterThan(20);
    for (const s of sels) for (const part of s.split(/,(?![^(]*\))/)) expect(part.trim()).toMatch(/^:root\[data-theme="dark"\]/);
  });
  it("phone.css has no theme rules (dark.css keys every one on data-theme)", () => {
    expect(phone).not.toMatch(/data-theme/);
  });
  it("the hands-on light inks match theme.css", () => {
    const names: Record<string, string> = { ink: "ink", inkSoft: "ink-soft", inkFaint: "ink-faint", paper: "paper", tomato: "tomato", tomatoDeep: "tomato-deep", basil: "basil", basilDeep: "basil-deep", amber: "amber", amberDeep: "amber-deep", plum: "plum", sky: "sky", skyDeep: "sky-deep", cheer: "cheer" };
    for (const [k, css] of Object.entries(names)) expect((SHIFT_LIGHT_TOKENS as Record<string, string>)[k]).toBe(lightTok(css));
  });
});

describe("Settings › Appearance", () => {
  it("defaults to Match device; a stored choice survives; nonsense is Match device", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("auto");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: "dark" }));
    expect(getSettings().theme).toBe("dark");
    resetSettingsCache();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: "purple" }));
    expect(getSettings().theme).toBe("auto");
  });
  it("Dark / Light set data-theme; Match device follows the device, live", () => {
    let deviceDark = false;
    mockMedia((q) => /prefers-color-scheme: dark/.test(q) && deviceDark);
    const seen: string[] = [];
    const off = onThemeChange((t) => seen.push(t));
    getSettings();
    expect(currentTheme()).toBe("light");
    setSettings({ theme: "dark" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    setSettings({ theme: "light" });
    expect(currentTheme()).toBe("light");
    setSettings({ theme: "auto" });
    expect(currentTheme()).toBe("light");
    deviceDark = true;
    for (const f of mqListeners) f();
    expect(currentTheme()).toBe("dark");
    expect(seen.slice(-3)).toEqual(["dark", "light", "dark"]); // (the first paint, from no attribute, may report too)
    off();
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).theme).toBe("auto");
  });
  it("the account's copy of the settings applies its theme", () => {
    mockMedia(() => false);
    getSettings();
    adoptSettings({ theme: "dark" });
    expect(currentTheme()).toBe("dark");
  });
  it("the toolbar colour follows: both metas get the chosen page colour; with Match device each keeps its own", () => {
    mockMedia(() => false);
    document.head.innerHTML = `<meta name="theme-color" content="x" media="(prefers-color-scheme: light)"><meta name="theme-color" content="x" media="(prefers-color-scheme: dark)">`;
    getSettings();
    setSettings({ theme: "dark" });
    const metas = () => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content"));
    expect(metas()).toEqual([PAGE_COLOUR.dark, PAGE_COLOUR.dark]);
    setSettings({ theme: "auto" });
    expect(metas()).toEqual([PAGE_COLOUR.light, PAGE_COLOUR.dark]);
    document.head.innerHTML = "";
    expect(PAGE_COLOUR.light).toBe(lightTok("cream"));
    expect(PAGE_COLOUR.dark).toBe(darkTok("cream"));
  });
  it("storage blocked: Dark still applies for the visit (prefs fall back to memory)", () => {
    mockMedia(() => false);
    const set = Storage.prototype.setItem, get = Storage.prototype.getItem;
    Storage.prototype.setItem = () => { throw new Error("blocked"); };
    Storage.prototype.getItem = () => { throw new Error("blocked"); };
    try {
      resetStorageForTests(); resetSettingsCache();
      expect(getSettings().theme).toBe("auto");
      setSettings({ theme: "dark" });
      expect(currentTheme()).toBe("dark");
    } finally { Storage.prototype.setItem = set; Storage.prototype.getItem = get; }
  });
  it("resolveTheme", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
  it("the Settings sheet has the row, and picking Dark applies it", async () => {
    mockMedia(() => false);
    const { SettingsBody } = await import("../components/SettingsBody");
    render(<SettingsBody onClose={noop} fileNote={null} setFileNote={noop} />);
    const group = screen.getByRole("radiogroup", { name: "Appearance" });
    expect([...group.querySelectorAll("[role=radio]")].map((b) => b.textContent)).toEqual(["Light", "Dark", "Match device"]);
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(currentTheme()).toBe("dark");
  });
});

describe("no flash: public/assets/theme-boot.js sets the theme before the app runs", () => {
  const run = (path = "/") => {
    document.documentElement.removeAttribute("data-theme");
    window.history.replaceState(null, "", path);
    new Function(boot)();
    return document.documentElement.getAttribute("data-theme");
  };
  afterEach(() => { window.history.replaceState(null, "", "/"); });
  it("reads the stored choice (at the root and under a Pages path, where storage.ts scopes the key)", () => {
    mockMedia(() => false);
    expect(run()).toBe("light");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: "dark" }));
    expect(run()).toBe("dark");
    localStorage.clear();
    localStorage.setItem(`full-plate/${SETTINGS_KEY}`, JSON.stringify({ theme: "dark" }));
    expect(run("/full-plate/index.html")).toBe("dark");
    // before the one-time migration: the unscoped key
    localStorage.clear();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: "dark" }));
    expect(run("/full-plate/")).toBe("dark");
  });
  it("Match device (or nothing stored) follows the device; anything broken is light", () => {
    mockMedia((q) => /dark/.test(q));
    expect(run()).toBe("dark");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: "light" }));
    expect(run()).toBe("light");
    localStorage.setItem(SETTINGS_KEY, "{not json");
    expect(run()).toBe("light");
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = () => { throw new Error("blocked"); };
    try { expect(run()).toBe("dark"); } finally { Storage.prototype.getItem = get; }
  });
  it("index.html loads it in <head>, before the app, from the page's own folder (the Pages CSP allows it)", () => {
    const html = readFileSync(join(PKG, "index.html"), "utf8");
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toMatch(/<script src="\.\/assets\/theme-boot\.js"><\/script>/);
    expect(head).toMatch(/<meta name="color-scheme" content="light dark" \/>/);
    expect(html.indexOf("theme-boot.js")).toBeLessThan(html.indexOf("/src/main.tsx"));
    expect(boot).not.toMatch(/setItem|removeItem|eval\(/);
  });
});

describe("canvases by theme", () => {
  const getter = (vars: Record<string, string>) => (n: string) => vars[n] ?? "";
  it("light: no --art-* so the floor and the kitchen are exactly as before", () => {
    expect(readArt(getter({}), FLOOR_DEFAULTS, {})).toEqual({});
    expect(readFloorPalette(getter({}))).toEqual(FLOOR_DEFAULTS);
  });
  it("dark: --art-* replace art colours (alpha kept); tokens are never read as art; junk is ignored", () => {
    const p = readFloorPalette(getter({ "--art-floor-a": "#6e5539", "--art-shadow": "rgba(0, 0, 0, 0.38)", "--art-ink": "#ffffff", "--art-tile-a": "url(x)", "--ink": "#f3eadb" }));
    expect(p.floorA).toBe("#6e5539");
    expect(p.shadow).toBe("rgba(0, 0, 0, 0.38)");
    expect(p.tileA).toBe(FLOOR_DEFAULTS.tileA);
    expect(p.ink).toBe("#f3eadb");
  });
  it("every --art-* in dark.css names a real art key of the floor or the kitchen", () => {
    const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const keys = new Set([...Object.keys(FLOOR_DEFAULTS), ...Object.keys(DEFAULT_PALETTE)].map(kebab));
    const vars = [...dark.matchAll(/--art-([a-z-]+):/g)].map((m) => m[1]!);
    expect(vars.length).toBeGreaterThan(40);
    for (const v of vars) expect(keys.has(v)).toBe(true);
  });
  it("the postcard's room keeps the light look in dark", () => {
    const p = readFloorPalette(getter({ "--art-floor-a": "#000000", "--ink": "#f3eadb", "--paper": "#24201c" }), "light");
    expect(p).toEqual(FLOOR_DEFAULTS);
  });
  it("the hands-on kitchen in dark: night art, light inks (its own pills pair them with fixed colours)", () => {
    const p = readShiftPalette(getter({ "--art-floor-a": "#6e5539", "--ink": "#f3eadb", "--paper": "#24201c", "--cream": "#1b1714" }));
    expect(p.floorA).toBe("#6e5539");
    expect(p.ink).toBe("#2b2622");
    expect(p.paper).toBe("#fffdf8");
    expect(p.cream).toBe("#1b1714");
    // light theme: the package's own read, untouched
    expect(readShiftPalette(getter({ "--ink": "#2b2622" })).ink).toBe("#2b2622");
  });
});

// ── the phone ──
const upright = () => mockMedia((q) => q === PHONE_QUERY || q === PHONE_ANY_QUERY);
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
beforeAll(async () => { await Promise.all([import("../canvas/RestaurantView"), import("../lib/regulars"), import("../lib/floorCamera")]); });
function owner(service = false): AppState {
  let s = appReducer(initialAppState, { type: "new", cmd: { type: "NEW_GAME", seed: 7, districtId: content.districts[0]!.id, restaurantName: "Pocket Bistro", difficulty: "normal" } });
  for (const id of ["margherita", "cheeseburger", "soft_drink"]) {
    const d = content.dishes.find((x) => x.id === id);
    if (d) s = appReducer(s, { type: "command", cmd: { type: "ADD_MENU_ITEM", dishId: id, price: d.suggestedPrice } });
  }
  return service ? appReducer(s, { type: "command", cmd: { type: "START_SERVICE" } }) : s;
}

describe("the phone's morning strip", () => {
  it("the morning's notices, Today, Try and gossip sit in one wrapper above the tabs' content", () => {
    const s = owner();
    render(<Planning game={s.game!} send={noop} tab="menu" onTab={noop} meta={s.meta} />);
    const strip = screen.getByTestId("morning-strip");
    const notices = document.querySelector(".planning__notices");
    if (notices) expect(strip.contains(notices)).toBe(true);
    const body = document.querySelector(".planning__body")!;
    expect(strip.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip.contains(body)).toBe(false);
  });
  it("is a swipe row on a phone only (display: contents elsewhere), each card a snap stop, the urgent ones first", () => {
    expect(theme).toMatch(/\.morning \{ display: contents; \}/);
    const block = phone.slice(phone.indexOf("Round 15 — C"), phone.indexOf("/* A phone held sideways"));
    expect(block).toMatch(/html \.morning:not\(:empty\) \{[^}]*overflow-x: auto;[^}]*scroll-snap-type: x mandatory;/);
    expect(block).toMatch(/scroll-snap-align: start/);
    expect(block).toMatch(/html \.morning > \.planning__notices > \* \{ order: 1; \}/);
    expect(block).toMatch(/html \.morning \.gossip \{ order: 4;/);
  });
});

describe("polish", () => {
  it("the service sheet's peek offers the bar shift as well as cook / serve", () => {
    upright();
    const s = owner(true);
    const roles: string[] = [];
    render(<Service game={s.game!} app={s} send={noop} runTicks={noop} onSkip={noop} onJumpIn={(r) => roles.push(r)} />);
    fireEvent.click(screen.getByRole("button", { name: "Run the bar yourself, for the rest of tonight" }));
    fireEvent.click(screen.getByRole("button", { name: /Cook it yourself/ }));
    expect(roles).toEqual(["bar", "chef"]);
  });
  it("the dock's hints wrap inside their strip on a phone (no word cut at the edge); the day's beats fit one line", () => {
    const block = phone.slice(phone.indexOf("Round 15 — C"), phone.indexOf("/* A phone held sideways"));
    expect(block).toMatch(/html \.actiondock \.openbar__hints > \* \{ white-space: normal; max-width: 100%;/);
    expect(block).toMatch(/dayrhythm__beat:not\(\.is-now\) \.dayrhythm__label \{ position: absolute;/);
  });
  it("decorative glyphs the probe flagged are hidden from the contrast count and from screen readers", () => {
    expect(readFileSync(join(SRC, "screens/paths/StarsTab.tsx"), "utf8")).toMatch(/starshero__stars" role="img"/);
    expect(readFileSync(join(SRC, "screens/planning/MenuMatrixPanel.tsx"), "utf8")).toMatch(/aria-hidden="true">●/);
  });
});
