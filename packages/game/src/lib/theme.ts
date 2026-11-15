/**
 * Round 15 (C, red-team U19): Light / Dark / Match device.
 *
 * The page's colours are custom properties in theme.css; `data-theme="dark"` on <html> swaps them (theme.css "Round 15 —
 * C: dark"). The attribute is always the RESOLVED theme ("light" | "dark"), never "auto", so CSS needs one dark block.
 *
 * Before the first paint, `public/assets/theme-boot.js` (a classic, same-origin script in <head>, so the Pages CSP's
 * `script-src 'self'` allows it) reads the stored choice and sets the attribute; this module takes over once the app
 * runs: Settings changes, the device switching between light and dark while "Match device" is on, and the account's
 * copy of the settings arriving (lib/prefsSync). Canvases that read the tokens once per resize listen with
 * `onThemeChange` and re-read them.
 */
export type ThemePref = "light" | "dark" | "auto";
export type Theme = "light" | "dark";

/** The page colour under each theme (`--cream`): the browser's toolbar (theme-color) matches it. */
export const PAGE_COLOUR: Record<Theme, string> = { light: "#fbf4e6", dark: "#1b1714" };

const QUERY = "(prefers-color-scheme: dark)";
const deviceDark = (): boolean => { try { return typeof matchMedia === "function" && matchMedia(QUERY).matches; } catch { return false; } };

export function resolveTheme(pref: ThemePref, dark = deviceDark()): Theme {
  return pref === "dark" || (pref === "auto" && dark) ? "dark" : "light";
}

let pref: ThemePref = "auto";
let watching = false;
/** Held so the browser can't collect the query list (and its listener) while the page is open. */
let query: MediaQueryList | null = null;
const listeners = new Set<(t: Theme) => void>();

/** The theme on screen now. */
export function currentTheme(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function paint(): void {
  if (typeof document === "undefined") return;
  const t = resolveTheme(pref);
  const root = document.documentElement;
  const was = root.getAttribute("data-theme");
  root.setAttribute("data-theme", t);
  // the toolbar colour: both media-keyed metas get the chosen page colour (with "Match device" each keeps its own)
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const media = m.getAttribute("media") ?? "";
    m.setAttribute("content", PAGE_COLOUR[pref === "auto" ? (/dark/.test(media) ? "dark" : "light") : t]);
  }
  if (was !== t) for (const l of listeners) { try { l(t); } catch { /* a listener never breaks the page */ } }
}

/** Applies a stored or newly picked preference (lib/settings calls this). */
export function applyTheme(p: ThemePref): void {
  pref = p;
  if (!watching && typeof matchMedia === "function") {
    watching = true;
    try { query = matchMedia(QUERY); query.addEventListener("change", () => { if (pref === "auto") paint(); }); } catch { /* old browsers: no live follow */ }
  }
  paint();
}

/** Called with the new theme whenever the page's theme flips. Returns an unsubscribe. */
export function onThemeChange(fn: (t: Theme) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
