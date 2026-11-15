/**
 * Round 15 (C, U19): the canvases' art colours (wood, tile, steel, paving…) by theme.
 *
 * The floor (floorPalette.ts) and the hands-on kitchen (@full-plate/handson palette.ts) read their theme TOKENS
 * (--ink, --paper, --tomato…) from CSS; their ART colours were fixed. In dark, dark.css defines `--art-<key>` (kebab
 * case: floorA → --art-floor-a) for the art keys, and this reads them, keeping alpha (rgba shadows and grain). In
 * light no `--art-*` exists, so nothing changes. A key that is a token (`skip`) is never read here.
 */
import { DEFAULT_PALETTE, readPalette, TOKEN_VARS, varReader, type Palette, type VarSource } from "@full-plate/handson/palette";

const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const COLOUR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+(?:[\s,/]+[\d.]+%?)?\s*\))$/i;

/** `--art-*` overrides for `defaults`' keys (those not in `skip`); only well-formed colours. */
export function readArt<T extends Record<string, string>>(source: VarSource, defaults: T, skip: Partial<Record<keyof T, unknown>>): Partial<T> {
  const get = varReader(source);
  const out: Partial<T> = {};
  if (!get) return out;
  for (const k of Object.keys(defaults) as (keyof T & string)[]) {
    if (k in skip) continue;
    const v = get(`--art-${kebab(k)}`).trim();
    if (v && COLOUR.test(v)) out[k] = v as T[typeof k];
  }
  return out;
}

/**
 * The light theme's token values (theme.css), for the hands-on kitchen in dark. The package's renderer pairs ink and
 * paper with fixed colours of its own (its prompt and hint pills are a dark rgba under `paper` text; the mini-game card
 * is a light rgba under `ink` text), so in dark its tickets, pills and HUD keep the light inks — paper tickets on a
 * night kitchen — and only the room (cream, the art) goes dark. A test holds these to theme.css.
 */
export const SHIFT_LIGHT_TOKENS: Partial<Palette> = {
  ink: "#2b2622", inkSoft: "#5c534a", inkFaint: "#6a5f54", paper: "#fffdf8",
  tomato: "#c4412b", tomatoDeep: "#b93c29", basil: "#3c7a37", basilDeep: "#376a33", amber: "#e9a23b", amberDeep: "#9a5c0c",
  plum: "#8a5a9e", sky: "#4f8fb8", skyDeep: "#3a7398", cheer: "#fdf0c9",
};

/** The hands-on kitchen's palette: the package's token read, plus (in dark) the light inks and the night art. */
export function readShiftPalette(source: VarSource): Palette {
  const base = readPalette(source);
  const art = readArt(source, DEFAULT_PALETTE, TOKEN_VARS);
  if (!Object.keys(art).length) return base; // light: exactly as before
  const branded = typeof document !== "undefined" && document.documentElement.hasAttribute("data-brand");
  const awning = branded ? {} : { awningA: SHIFT_LIGHT_TOKENS.tomato!, awningB: SHIFT_LIGHT_TOKENS.paper! };
  return { ...base, ...SHIFT_LIGHT_TOKENS, ...awning, ...art };
}
