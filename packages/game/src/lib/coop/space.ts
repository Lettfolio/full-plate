/**
 * Round 15 (E): the artifact owner's look at the shared space (Settings › Shared space, shown only when the `user`
 * capability says `isOwner()`). Everything here is what the rules already allow: anyone can READ the four per-player
 * prefixes (`fps`, `fpr`, `fpc`, `fpb`), and only the artifact's owner — besides each player — can DELETE in them
 * (`write: "owner"` on the prefix rules, scripts/lib/dbRules.ts). Nothing is written but deletes.
 *
 * What can be listed: each prefix's own documents, one per player — the share marker `fps/<id>`, the reviews document
 * `fpr/<id>`, the co-op marker `fpc/<id>`, the board document `fpb/<id>`. What can't: a player's snapshots and co-op
 * session documents, which sit in collections named after a hash of a code (`fps/<id>/s…`, `fpc/<id>/c…`), and the db
 * can only list a collection whose name you know. Removing a player's share marker still makes all their codes open
 * nothing (a code is found through the marker) until they share again.
 */
import { checkBoardDoc } from "../boardDoc";
import { checkMarker, checkVisits, cleanNick, runtimeUser, type SDb } from "../../state/share";
import { CAPS, sizeOf, type DocKind } from "./limits";

export interface SpaceDoc { path: string; kind: DocKind; bytes: number; ok: boolean }
export interface SpacePlayer { id: string; nick: string; me: boolean; docs: SpaceDoc[]; bytes: number; flagged: boolean }

const PREFIXES: { root: "fps" | "fpr" | "fpc" | "fpb"; kind: DocKind; ok: (id: string, raw: unknown) => boolean }[] = [
  { root: "fps", kind: "pub", ok: (_id, raw) => checkMarker("fps", raw) !== null },
  { root: "fpr", kind: "visits", ok: (_id, raw) => checkVisits(raw) !== null },
  { root: "fpc", kind: "coopMe", ok: (_id, raw) => checkMarker("fpc", raw) !== null },
  { root: "fpb", kind: "board", ok: (id, raw) => checkBoardDoc(id, raw) !== null },
];
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Is the viewer the artifact's own owner (never a person merely granted Owner)? False wherever nothing says so. */
export async function viewerIsOwner(): Promise<boolean> {
  try { const u = await runtimeUser(); return u ? (await u.isOwner()) === true : false; } catch { return false; }
}

/** Every player with a listable document, flagged ones (over a cap, or not a document the game writes) first. */
export async function surveySpace(l: { db: SDb; uid: string }): Promise<SpacePlayer[]> {
  const by = new Map<string, SpacePlayer>();
  for (const p of PREFIXES) {
    const s = await l.db.collection(p.root).limit(1000).get();
    for (const d of s.docs) {
      const raw = d.data();
      const bytes = sizeOf(raw);
      const ok = bytes <= CAPS[p.kind] && p.ok(d.id, raw);
      const pl = by.get(d.id) ?? { id: d.id, nick: "", me: d.id === l.uid, docs: [], bytes: 0, flagged: false };
      pl.docs.push({ path: `${p.root}/${d.id}`, kind: p.kind, bytes, ok });
      pl.bytes += bytes;
      pl.flagged ||= !ok;
      // the nickname the player chose (board first, else their newest review's); never their account name
      if (!pl.nick && ok) {
        const o = obj(raw);
        const n = p.root === "fpb" ? cleanNick(o.nick) : p.root === "fpr" ? cleanNick(Object.values(obj(o.r)).map(obj).find((r) => r.nick)?.nick) : "";
        if (n) pl.nick = n;
      }
      by.set(d.id, pl);
    }
  }
  return [...by.values()].sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.bytes - a.bytes || (a.id < b.id ? -1 : 1));
}

/** Delete a player's listable documents (the owner may, by the rules). Resolves how many went and how many were refused. */
export async function removePlayer(l: { db: SDb }, p: Pick<SpacePlayer, "docs">): Promise<{ removed: number; refused: number }> {
  let removed = 0, refused = 0;
  for (const d of p.docs) {
    try { await l.db.doc(d.path).delete(); removed++; } catch { refused++; }
  }
  return { removed, refused };
}
