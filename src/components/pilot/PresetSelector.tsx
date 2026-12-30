"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { computeSandbox } from "@/sandbox/compute";
import { presetForYear } from "@/sandbox/years";
import { storageKey } from "@/sandbox/overlay";
import { defaultYear, presetIds } from "@/sandbox/types";

export const gradeTone = { A: "good", B: "good", C: "watch", D: "bad", F: "bad" };

function Choices({ close, companies, change }: {
  close: () => void; companies: { id: string; name: string; isDemo: boolean }[]; change: (id: string) => void;
}) {
  const { activePresetId, switchPreset, years, overlays } = useSandbox();
  const options = useMemo(() => presetIds.map(id => {
    const year = years[id] ?? defaultYear;
    const preset = presetForYear(id, year);
    return { id, name: preset.company.name, grade: computeSandbox(preset, overlays[storageKey(id, year)]).scorecard.distressGrade };
  }), [overlays, years]);
  return (
    <div className="preset-list" role="menu" aria-label="Companies">
      {options.map(({ id, name, grade }) =>
        <button key={id} role="menuitem" aria-current={id === activePresetId}
          onClick={() => { switchPreset(id); close(); }}>
          <span>{name}</span>
          <b className={"grade-chip mono " + gradeTone[grade]}>{grade}</b>
        </button>)}
      {companies.filter(row => !row.isDemo).map(row =>
        <button key={row.id} role="menuitem" onClick={() => { change(row.id); close(); }}>{row.name}</button>)}
      <Link role="menuitem" href="/data#private-company" onClick={close} aria-label="+ Upload Your Own Company">
        <Plus size={15} /> Upload Your Own Company
      </Link>
    </div>
  );
}

export function PresetSelector({ companies, change }: {
  companies: { id: string; name: string; isDemo: boolean }[]; change: (id: string) => void;
}) {
  const { workspace } = useSandbox();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() { setOpen(false); trigger.current?.focus(); }
  return (
    <div className="company-picker sandbox-picker"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key === "Escape") { close(); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const parent = event.currentTarget;
        setOpen(true);
        requestAnimationFrame(() => {
          const items = Array.from(parent.querySelectorAll<HTMLElement>('[role="menuitem"]'));
          const index = items.findIndex(item => item === document.activeElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
            event.key === "ArrowUp" ? (index <= 0 ? items.length - 1 : index - 1) : (index + 1) % items.length;
          items[next]?.focus();
        });
      }}>
      <button aria-label="Active company" aria-expanded={open} aria-haspopup="menu" className="preset-trigger"
        title={workspace.company.name} ref={trigger} onClick={() => setOpen(!open)}>
        <span>{workspace.company.name}</span><ChevronDown size={14} aria-hidden />
      </button>
      {open && <Choices close={close} companies={companies} change={change} />}
    </div>
  );
}
