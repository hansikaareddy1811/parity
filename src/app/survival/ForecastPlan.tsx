"use client";

import { ArrowUpRight, ChevronDown, FileCheck, Undo2 } from "lucide-react";
import Link from "next/link";
import { SectionTitle } from "@/components/pilot/Panel";
import { SaveDraft } from "@/components/pilot/SaveDraft";
import type { DraftStatus } from "@/components/pilot/useDraft";
import type { Forecast } from "@/engine/forecast";
import { horizons, type Horizon } from "@/engine/survival";
import { money } from "@/lib/format";
import { shortfallText, sourceNames, sourceNotes } from "@/lib/plan-copy";
import type { ForecastPlan as Plan } from "@/lib/planning";
import styles from "./survival.module.css";

const purposes: Record<Horizon, string> = {
  4: "Immediate liquidity pressure", 13: "Default operational turnaround", 26: "Medium-term recovery", 52: "Annual cash planning",
};

export interface DebtOption { id: string; name: string; usable: boolean }

export function ForecastPlan({ plan, forecast, basis, dayZero, debt, prefill, demo, status, onChange, onBasis, onSave }: {
  plan: Plan; forecast: Forecast; basis: Plan["debtBasis"];
  /** First shortfall under each repayment schedule, before any liquidity control. */
  dayZero: { contractual: number | null; restructured: number | null };
  debt: { available: boolean; reason: string; options: DebtOption[]; selected: string | null; onSelect: (id: string | null) => void };
  prefill: { available: boolean; parts: string };
  demo: boolean; status: DraftStatus;
  onChange: (next: Partial<Plan>) => void; onBasis: (basis: Plan["debtBasis"]) => void; onSave: () => void;
}) {
  const restructured = basis === "restructured";
  const { horizon } = plan;
  return <section className="panel" aria-label="Forecast plan">
    <SectionTitle title="Forecast plan"><SaveDraft demo={demo} status={status} onSave={onSave} /></SectionTitle>
    <div className={styles.plan}>
      <div>
        <span className="eyebrow muted">Forecast horizon</span>
        <div className="tabs" role="group" aria-label="Forecast horizon">
          {horizons.map(weeks => <button key={weeks} type="button" aria-pressed={weeks === horizon} onClick={() => onChange({ horizon: weeks })}>{weeks} weeks</button>)}
        </div>
        <p className="muted">{purposes[horizon]}. {horizon < 13 ? "Other modules keep looking 13 weeks ahead."
          : horizon > 13 ? "Weeks after the confirmed 13 use verified averages and the loan ledger." : "This is the confirmed schedule length."}</p>
      </div>
      <div>
        <span className="eyebrow muted">Debt service</span>
        <div className="tabs" role="group" aria-label="Debt service basis">
          <button type="button" aria-pressed={!restructured} onClick={() => onBasis("contractual")}>Contractual Debt Schedule</button>
          <button type="button" aria-pressed={restructured} disabled={!debt.available} onClick={() => onBasis("restructured")}>Restructured Debt Plan</button>
        </div>
        {debt.options.length > 0 && <label className={styles.scenario}>
          <span>Debt plan</span>
          <span className={styles.select}><select value={debt.selected ?? ""} onChange={event => debt.onSelect(event.target.value || null)}>
            <option value="">None</option>
            {debt.options.map(row => <option key={row.id} value={row.id} disabled={!row.usable}>{row.name}{row.usable ? "" : " (cannot be used now)"}</option>)}
          </select><ChevronDown size={13} aria-hidden /></span>
        </label>}
        {restructured ? <p role="status">
          Debt service over these {horizon} weeks is <b className="mono">{money(forecast.debtService)} Cr</b>, against <b className="mono">{money(forecast.contractualDebtService)} Cr</b> under
          contract. First shortfall: <b>{shortfallText(dayZero.contractual, horizon)}</b> before, <b>{shortfallText(dayZero.restructured, horizon)}</b> after.
          {forecast.oneTime && <> Prepayments and fees of <b className="mono">{money(forecast.oneTime.amount)} Cr</b> are paid in the week of {forecast.oneTime.weekStart}.</>}
        </p> : <p className="muted">{debt.reason} {<Link href="/debt" className={styles.link}>Open 04 DEBT LAB <ArrowUpRight size={12} aria-hidden /></Link>}</p>}
        {forecast.matured.length > 0 && <p className="watch">No payment is estimated for {forecast.matured.join(", ")}. The loan matured with a balance outstanding.</p>}
      </div>
      <div>
        <span className="eyebrow muted">Weekly figures</span>
        <button type="button" className="btn" disabled={!prefill.available} onClick={() => onChange({ prefilled: !plan.prefilled })}>
          {plan.prefilled ? <><Undo2 size={14} aria-hidden /> Use confirmed weeks</> : <><FileCheck size={14} aria-hidden /> Prefill from Verified Data</>}
        </button>
        <p className="muted" role="status">{!prefill.available ? "Verify the income statement or the loan ledger to fill these weeks."
          : plan.prefilled ? "Open weeks now use " + prefill.parts + ". The confirmed schedule is unchanged." : "Fills open weeks from " + prefill.parts + ". Your own edits stay."}</p>
      </div>
    </div>
    <dl className={styles.sources}>
      {(["contractual", "historical", "user"] as const).map(source => <div key={source}>
        <dt><span className={styles.source} data-source={source}>{sourceNames[source]}</span></dt><dd>{sourceNotes[source]}</dd></div>)}
    </dl>
  </section>;
}
