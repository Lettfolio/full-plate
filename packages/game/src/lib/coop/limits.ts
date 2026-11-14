/**
 * Round 15 (E): limits inside one's own shared space (the Round 14 review's new Low). The `db` rules decide WHO writes
 * a document; nothing on the platform stops a Contributor making their own documents big (up to 256 KiB each) or many.
 * So the game caps what it writes, and every reader refuses a document over its kind's cap, or malformed, and
 * remembers that refusal for the rest of the page session (`refused`), so a document it turned down once is never
 * fetched again by a direct read. Caps are about ten times what an honest document of the kind ever needs.
 *
 * What this can't do: a query (a list of markers, a live review list, the challenge board) is delivered whole by the
 * platform, refused documents and all; there is no way to leave one id out of a query. Those reads are therefore cached
 * (`cachedList`) and made on a tap or once a page session, never in a loop, and a refused id is skipped without being
 * parsed. The cost of a stuffed document is then bounded by how often a reader asks, not by how often its writer
 * rewrites it. The owner can remove such documents (Settings › Shared space, `write: "owner"` on the prefixes).
 */
import type { SDb, SDocSnap } from "../../state/share";

/** The document kinds the game shares, and the most each may be (bytes of its JSON). */
export const CAPS = {
  /** `fps/<uid>` "I share" marker: `{kind, v}`. */
  pub: 1024,
  /** `fps/<uid>/s…/snap`: a snapshot is under 20 kB with every list full. */
  snap: 48 * 1024,
  /** `fpr/<uid>`: 30 reviews of about 110 bytes. */
  visits: 12 * 1024,
  /** `fpc/<uid>` co-op marker: 20 join keys of 33 characters. */
  coopMe: 2048,
  /** `fpc/<uid>/c…/host`: the board (40 dishes, 40 staff) and the evening; about 7 kB full. */
  host: 32 * 1024,
  /** `fpc/<uid>/c…/guest`: the plan; about 4 kB full. */
  guest: 16 * 1024,
  /** `fpb/<uid>` challenge board: 8 days of one score each. */
  board: 2048,
} as const;
export type DocKind = keyof typeof CAPS;

/** How many of each a player keeps at once (the writers keep to these; readers refuse documents that don't). */
export const COUNTS = {
  /** Snapshots (one per shared game): state/share.ts MAX_SHARES. */
  shares: 12,
  /** Reviews in one visitor's own document: state/share.ts MAX_MY_REVIEWS. */
  reviews: 30,
  /** Join keys in a co-op marker. */
  joins: 20,
  /** Co-op sessions one player hosts at once (a new one ends the oldest). */
  hosting: 2,
  /** Days on one board document: today and the seven before. */
  boardDays: 8,
} as const;

/** The size the platform counts (UTF-8 bytes of the JSON body). */
export function sizeOf(body: unknown): number {
  try {
    const s = JSON.stringify(body) ?? "";
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? (i++, 4) : 3;
    }
    return n;
  } catch { return Infinity; }
}

/** A write the game refuses to make: the body is over its kind's cap. */
export class TooBig extends Error { readonly code = "too_big"; constructor(kind: DocKind, n: number) { super(`${kind} document of ${n} bytes is over ${CAPS[kind]}`); } }
/** Throws TooBig when `body` is over the cap for `kind`. */
export function capWrite(kind: DocKind, body: unknown): void {
  const n = sizeOf(body);
  if (n > CAPS[kind]) throw new TooBig(kind, n);
}

// ── refusals and cached lists, per page session (one per db handle: tests act as several viewers at once) ──
interface Session { refused: Map<string, string>; lists: Map<string, { at: number; docs: Promise<SDocSnap[]> }> }
const sessions = new WeakMap<object, Session>();

const sessionOf = (db: SDb | null): Session => {
  if (!db) return { refused: new Map(), lists: new Map() };
  let s = sessions.get(db);
  if (!s) { s = { refused: new Map(), lists: new Map() }; sessions.set(db, s); }
  return s;
};
/** Was this path refused this session (and why)? */
export const refused = (db: SDb | null, path: string): string | null => sessionOf(db).refused.get(path) ?? null;
/** Remember a refusal (bounded: a page session that refused thousands of documents keeps the newest). */
export function refuse(db: SDb | null, path: string, why: "big" | "bad"): void {
  const r = sessionOf(db).refused;
  if (r.size > 2000) r.delete(r.keys().next().value!);
  r.set(path, why);
}
/** How many refusals this session (the Shared space panel and the tests read it). */
export const refusalCount = (db: SDb | null): number => sessionOf(db).refused.size;

/** Real fetches by `readCapped` and the reads it skipped (tests). */
export const stats = { gets: 0, skipped: 0 };
/**
 * A document as a reader may use it: null when it doesn't exist, is over `kind`'s cap, or `check` turns it down; a
 * refusal is remembered and the path is never fetched again this session.
 */
export async function readCapped<T>(db: SDb, path: string, kind: DocKind, check: (raw: unknown) => T | null): Promise<T | null> {
  if (sessionOf(db).refused.has(path)) { stats.skipped++; return null; }
  stats.gets++;
  const s = await db.doc(path).get();
  return s.exists ? usable(db, path, kind, s.data(), check) : null;
}
/** The same test for a body that arrived another way (a snapshot callback, a list row). `db` null: no memory. */
export function usable<T>(db: SDb | null, path: string, kind: DocKind, raw: unknown, check: (raw: unknown) => T | null): T | null {
  const r = sessionOf(db).refused;
  if (r.has(path)) { stats.skipped++; return null; }
  if (sizeOf(raw) > CAPS[kind]) { refuse(db, path, "big"); return null; }
  const v = check(raw);
  if (v === null) refuse(db, path, "bad");
  return v;
}
/** Rows of a list, refused ones left out (each looked at once per session). */
export function usableRows<T>(db: SDb | null, collection: string, kind: DocKind, docs: readonly SDocSnap[], check: (id: string, raw: unknown) => T | null): T[] {
  const out: T[] = [];
  for (const d of docs) {
    const v = usable(db, `${collection}/${d.id}`, kind, d.data(), (raw) => check(d.id, raw));
    if (v !== null) out.push(v);
  }
  return out;
}

// ── lists read once in a while, not on every lookup ──
/** A collection's documents, from this session's cache when it is younger than `maxAgeMs`. */
export function cachedList(db: SDb, collection: string, maxAgeMs: number, now = Date.now()): Promise<SDocSnap[]> {
  const lists = sessionOf(db).lists;
  const c = lists.get(collection);
  if (c && now - c.at < maxAgeMs && now >= c.at) return c.docs;
  const docs = db.collection(collection).limit(1000).get().then((s) => s.docs);
  lists.set(collection, { at: now, docs });
  docs.catch(() => { if (lists.get(collection)?.docs === docs) lists.delete(collection); });
  return docs;
}
/** Forget the cached list (my own write changed it). */
export const dropList = (db: SDb, collection: string): void => { sessionOf(db).lists.delete(collection); };

