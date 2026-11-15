/**
 * Round 15 review: the nickname picker (visit, co-op invite, the friends' board). A choice from the fixed list in
 * state/share.ts — never a text box, so no player can show another player words of their own.
 */
import { NICKS } from "../state/share";

export function NickSelect({ value, onChange, label = "Your nickname", none = "Choose a name" }: { value: string; onChange: (v: string) => void; label?: string; none?: string }) {
  return (
    <label className="field">
      <span className="field__label">{label} <span className="muted">(pick one)</span></span>
      <select className="input nickselect" value={NICKS.includes(value) ? value : ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">{none}</option>
        {NICKS.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  );
}
