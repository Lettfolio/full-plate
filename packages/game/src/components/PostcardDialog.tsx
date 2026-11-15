import { useEffect, useState } from "react";
import type { DayResult, GameState } from "@full-plate/sim-core";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { canSharePng, isBestNight, makePostcard, offerPng, postcardFileName, sharePng, type PostcardSize } from "../lib/postcard";
import { MENU_NAMES, useBrand } from "../lib/brand";
import "../screens/planning/BrandTab.css";

/**
 * Round 12 (B): "Postcard" — a preview of tonight's card (landscape 1200×630 or portrait 1080×1350) and "Save
 * postcard", which offers the PNG through the save-file path. The layout follows the brand's menu style.
 */
export function PostcardDialog({ game, result, onClose, gold: goldOk = false }: { game: GameState; result?: DayResult | null | undefined; onClose: () => void; gold?: boolean }) {
  const brand = useBrand();
  const [size, setSize] = useState<PostcardSize>("landscape");
  const [gold, setGold] = useState(goldOk); // R15-D: the book of firsts' gold edge, on once earned (she can take it off)
  const [card, setCard] = useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    setCard(null); setNote("");
    void makePostcard(game, size, result, brand ?? undefined, goldOk && gold).then((canvas) => {
      if (!live) return;
      let url = "";
      try { url = canvas.toDataURL("image/png"); } catch { /* no preview, can still try to save */ }
      setCard({ canvas, url });
    });
    return () => { live = false; };
  }, [game, size, result, brand, gold, goldOk]);
  const fileName = postcardFileName(game.restaurantName, result?.day ?? game.history.at(-1)?.day ?? game.day, size);
  const save = async () => {
    if (!card) return;
    setNote("Saving…");
    const r = await offerPng(card.canvas, fileName);
    setNote(r === "saved" ? "Postcard saved ✓" : r === "declined" ? "No file was saved." : "Sorry, the postcard couldn't be made.");
  };
  // Round 14 (E, U18): on a phone that can share a picture, Share opens the share sheet (Messages, WhatsApp…) with
  // the PNG; Save still downloads it. Elsewhere only Save shows.
  const [canShare] = useState(canSharePng);
  const share = async () => {
    if (!card) return;
    setNote("");
    const r = await sharePng(card.canvas, fileName, game.restaurantName);
    if (r === "unsupported") { await save(); return; }
    setNote(r === "shared" ? "Sent ✓" : r === "declined" ? "" : "Sorry, it couldn't be shared. Save it instead.");
  };
  const day = result ?? game.history.at(-1);
  const best = !!day && isBestNight(game.history, day);
  return (
    <Dialog title="Send a postcard" kicker={game.restaurantName} stamp={<Icon name="restaurant" size={28} />} onClose={onClose} wide className="postcard">
      <div className="postcard__bar">
        <div className="seg" role="radiogroup" aria-label="Postcard shape">
          {(["landscape", "portrait"] as const).map((s) => (
            <button key={s} className="seg__opt" role="radio" aria-checked={size === s} onClick={() => setSize(s)}>{s === "landscape" ? "Wide" : "Tall"}</button>
          ))}
        </div>
        {goldOk && <label className="postcard__gold small"><input type="checkbox" checked={gold} onChange={(e) => setGold(e.target.checked)} />Gold edge</label>}
        <span className="small muted">{brand ? `${MENU_NAMES[brand.menu]} style — change it in Brand` : ""}</span>
      </div>
      <div className={`postcard__preview postcard__preview--${size}`}>
        {card?.url ? <img src={card.url} alt={`Postcard of ${game.restaurantName}`} /> : <div className="postcard__wait small muted">{card ? "Preview not available here — you can still save it." : "Drawing your postcard…"}</div>}
      </div>
      {best && <p className="postcard__best"><Icon name="trophy" size={20} />Your best night yet: the card says so.</p>}
      <p className="small muted">Just the restaurant: its name, logo, room and the day's numbers. Nothing about you.</p>
      <div className="postcard__buttons">
        <span className="small" role="status">{note}</span>
        <button className="btn btn--tap" onClick={onClose}>Close</button>
        {canShare && <button className="btn btn--tap" disabled={!card} onClick={() => void save()}>Save</button>}
        {canShare
          ? <button className="btn btn--green btn--tap" data-autofocus disabled={!card} onClick={() => void share()}><Icon name="forward" size={20} />Share postcard</button>
          : <button className="btn btn--green btn--tap" data-autofocus disabled={!card} onClick={() => void save()}><Icon name="check" size={20} />Save postcard</button>}
      </div>
    </Dialog>
  );
}

/** The button that opens it (Evening, Restaurant tab). */
export function PostcardButton({ game, result, className = "btn btn--sm", gold = false }: { game: GameState; result?: DayResult | null | undefined; className?: string; gold?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`${className} postcard__open`} onClick={() => setOpen(true)}>Postcard</button>
      {open && <PostcardDialog game={game} result={result} gold={gold} onClose={() => setOpen(false)} />}
    </>
  );
}
