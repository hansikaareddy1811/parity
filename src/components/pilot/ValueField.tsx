"use client";

import { useId, useState } from "react";

/** Accept the separators and signs people type, without changing the figure. */
export function cleanFigure(text: string) {
  return text.trim().replace(/[,₹%\s]/g, "").replace(/^[−–]/, "-").replace(/^(-?)\./, "$10.").replace(/\.$/, "")
    .replace(/^(-?)0+(?=\d)/, "$1");
}

/** A typed figure. Only valid text reaches the scenario, and a blank optional field reports null. */
export function ValueField({ label, value, unit, valid, optional = false, placeholder, onChange }: {
  label: string; value: string | null; unit: string; valid: (text: string) => boolean;
  optional?: boolean; placeholder?: string; onChange: (value: string | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ text: string; value: string | null } | null>(null);
  // An edit in progress only belongs to the value it was made against.
  if (draft && draft.value !== value) setDraft(null);
  const accepted = (text: string) => text === "" ? optional : valid(text);
  const text = draft?.text ?? value ?? "";
  const invalid = !accepted(cleanFigure(text));
  return (
    <div className="value-field">
      <label htmlFor={id}>{label}</label>
      <span>
        <input id={id} type="text" inputMode="decimal" autoComplete="off" value={text} placeholder={placeholder} aria-invalid={invalid || undefined}
          onFocus={event => event.currentTarget.select()}
          onChange={({ currentTarget: input }) => {
            const next = cleanFigure(input.value);
            const ok = accepted(next);
            setDraft({ text: input.value, value: ok ? next || null : value });
            if (ok) onChange(next || null);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        <span className="muted">{unit}</span>
      </span>
    </div>
  );
}
