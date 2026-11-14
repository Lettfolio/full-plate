/**
 * Round 14 (B): what a game leaves in the shared db goes with it. Deleting a game (Your games › Delete) or losing it
 * (game over) stops its share (snapshot, and the "I share" marker if it was the last) and ends a co-op day it was
 * hosting (the host document is deleted). Lazy: loaded only at those two moments. Without the Claude link it does
 * nothing (there is nothing shared). Visitors' reviews are theirs (only they can write their documents): they point
 * at a code that now opens nothing.
 */
import type { GameState } from "@full-plate/sim-core";
import { forgetShare, gameKey, link, readMe } from "../state/share";
import type { SaveStore } from "../state/saveStore";
import { endHosting } from "./coop/session";
import { getHostFlag, setHostFlag } from "./coop/hostFlag";

/** Stop sharing this game and end its co-op day, if any. Never throws. */
export async function forgetGameSocial(g: Pick<GameState, "seed" | "districtId" | "restaurantName">): Promise<void> {
  const key = gameKey(g);
  const f = getHostFlag();
  if (f && f.game === key) setHostFlag(null);
  try {
    const l = await link();
    if ("off" in l) return;
    if (f && f.game === key) await endHosting(l, f.code).catch(() => {});
    await forgetShare(l, key).catch(() => {});
  } catch { /* nothing shared, or no db: nothing to do */ }
}

/**
 * Before a slot is deleted: work out which game it holds, then let the delete go ahead while the shared documents are
 * removed in the background. Round 15 (E): found by the ACCOUNT's own record, not only this device's slot —
 *   1. this device's copy (`peek` writes nothing);
 *   2. else the slot's account copy, read as a save file would be (no settling, nothing written);
 *   3. else the restaurant's name: my private record names each shared game (`Me.names`), and a share whose name is
 *      the deleted slot's, with no other game of that name left in Your games, is the one.
 */
export async function forgetSlotSocial(store: Pick<SaveStore, "load"> & Partial<Pick<SaveStore, "exportFile" | "list">>, slotId: string): Promise<void> {
  let game: Pick<GameState, "seed" | "districtId" | "restaurantName"> | null = null;
  try { game = (await store.load(slotId, { peek: true }))?.loaded.game ?? null; } catch { /* unreadable: try the account's copy */ }
  const view = store.list?.().find((s) => s.slotId === slotId);
  // only a slot with no copy here needs its account copy read (it is slower: the delete waits for it)
  if (!game && store.exportFile && (!view || view.where === "account")) {
    try {
      const f = await store.exportFile(slotId);
      if (f) game = (await (await import("../state/saveFiles")).decodeSaveFile(f.text)).loaded.game;
    } catch { /* no account copy either */ }
  }
  if (game) { void forgetGameSocial(game); return; }
  const slots = store.list?.() ?? [];
  const name = view?.restaurantName;
  if (name) void forgetByName(name, slots.filter((s) => s.slotId !== slotId).map((s) => s.restaurantName));
}

/** Stop the share recorded under this restaurant name, unless another game still in Your games has that name. Never throws. */
export async function forgetByName(name: string, others: readonly string[]): Promise<boolean> {
  if (others.includes(name)) return false; // two games of one name: can't tell which share is whose, so leave it
  try {
    const l = await link();
    if ("off" in l) return false;
    const me = await readMe(l);
    const keys = Object.entries(me.names ?? {}).filter(([k, n]) => n === name && k in me.shares).map(([k]) => k);
    if (keys.length !== 1) return false;
    const f = getHostFlag();
    if (f && f.game === keys[0]) { setHostFlag(null); await endHosting(l, f.code).catch(() => {}); }
    return await forgetShare(l, keys[0]!);
  } catch { return false; }
}
