"use client";

import { useId, useState, type ReactNode } from "react";
import * as Slider from "@radix-ui/react-slider";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { demoYears } from "@/sandbox/types";
import { CalendarDays, ChevronDown, Database } from "lucide-react";
import Link from "next/link";

function ReportingPeriod({ period }: { period: string | null }) {
  const { isDemo, year, switchYear } = useSandbox();
  // Private profiles have one current, verified schedule and loan ledger.
  if (!isDemo) return <span className="period"><CalendarDays size={15} aria-hidden />{period ? period + " · Consolidated" : "Period not verified"}</span>;
  return (
    <div className="period">
      <label className="year-picker" title="Financial year · Synthetic demo">
        <CalendarDays size={14} aria-hidden />
        <select aria-label="Financial year" value={year} onChange={event => switchYear(event.target.value)}>
          {demoYears.map(label => <option key={label} value={label}>{label}</option>)}
        </select>
        <ChevronDown size={13} aria-hidden />
      </label>
      <span>Consolidated</span>
    </div>
  );
}

export function PageTitle({ title, period, children }: {
  title: string; period: string | null; children?: ReactNode;
}) {
  return (
    <header className="page-title">
      <h1>{title}</h1>
      <div className="page-context">
        <ReportingPeriod period={period} />
        <span>INR in crores</span>
        {children}
      </div>
    </header>
  );
}

export function EmptyWorkspace() {
  return (
    <div className="empty-workspace panel">
      <Database size={26} />
      <h1>No company selected</h1>
      <p>Add a company in Data Hub. Each module opens when you confirm its records.</p>
      <Link href="/data" className="btn">Open Data Hub</Link>
    </div>
  );
}

export function Kpi({ label, value, detail, tone }: {
  label: string; value: ReactNode; detail?: ReactNode; tone?: "good" | "bad" | "watch";
}) {
  return (
    <div className="kpi">
      <div className="eyebrow muted">{label}</div>
      <div className={`kpi-value mono ${tone ?? ""}`}>{value}</div>
      {detail != null && <div className="kpi-detail">{detail}</div>}
    </div>
  );
}

export function SectionTitle({ title, count, children }: {
  title: string; count?: number; children?: ReactNode;
}) {
  return (
    <div className="section-title">
      <h2>{title}{count != null && <span className="title-count">{count}</span>}</h2>
      {children}
    </div>
  );
}

export function ControlSlider({ label, value, min, max, step = 1, unit = "", onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ text: string; value: number } | null>(null);
  // An edit in progress only belongs to the value it was made against.
  if (draft && draft.value !== value) setDraft(null);
  const disabled = min === max;
  const displayUnit = value === 1 ? unit.replace(/(day|month)s$/, "$1") : unit;
  return (
    <div className="control-slider">
      <div className="control-heading">
        <label id={id} htmlFor={id + "-input"}>{label}</label>
        <span className="control-number">
          <input
            id={id + "-input"} type="number" min={min} max={max} step={step} disabled={disabled}
            aria-label={`${label} exact value`} value={draft?.text ?? value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={({ currentTarget: input }) => {
              const valid = input.value !== "" && input.validity.valid;
              setDraft({ text: input.value, value: valid ? input.valueAsNumber : value });
              if (valid) onChange(input.valueAsNumber);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          />
          <span>{displayUnit}</span>
        </span>
      </div>
      <Slider.Root min={min} max={disabled ? 1 : max} value={[value]} step={step}
        disabled={disabled} className="slider-root"
        onValueChange={([next]) => { if (next !== undefined) onChange(next); }}>
        <Slider.Track className="slider-track"><Slider.Range className="slider-range" /></Slider.Track>
        <Slider.Thumb className="slider-thumb" aria-labelledby={id} aria-valuetext={`${value}${displayUnit}`} />
      </Slider.Root>
    </div>
  );
}
