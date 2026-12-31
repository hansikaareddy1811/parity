"use client";

import { RotateCcw } from "lucide-react";
import Link from "next/link";
import { ControlSlider, SectionTitle } from "@/components/pilot/Panel";
import { SaveDraft } from "@/components/pilot/SaveDraft";
import type { DraftStatus } from "@/components/pilot/useDraft";
import { ValueField } from "@/components/pilot/ValueField";
import type { AllocationPlan, CompanyPosition } from "@/engine/allocation";
import { money, pct } from "@/lib/format";
import { amount, defaultWacc, type CapitalPlan } from "@/lib/planning";
import { itemHref } from "@/lib/readiness";
import styles from "./capital.module.css";

const isAmount = (text: string) => amount.safeParse(text).success;

export function Limits({ plan, allocation, position, planned, demo, status, onChange, onSave }: {
  plan: CapitalPlan; allocation: AllocationPlan; position: CompanyPosition; demo: boolean; status: DraftStatus;
  /** Debt Lab terms already take some of the closing cash. */
  planned: boolean;
  onChange: (next: Partial<CapitalPlan>) => void; onSave: () => void;
}) {
  const { debt, spendable, binding, committedCash } = allocation;
  return (
    <section className="panel" aria-label="Investment limits">
      <SectionTitle title="Investment limits">
        <SaveDraft demo={demo} status={status} onSave={onSave} />
      </SectionTitle>
      <div className={styles.limits}>
        <ValueField label="Available investment budget" unit="₹ Cr" value={plan.budget} valid={isAmount} optional placeholder="Not set"
          onChange={budget => onChange({ budget })} />
        <ValueField label="Minimum cash reserve" unit="₹ Cr" value={plan.minimumCashReserve} valid={isAmount}
          onChange={reserve => onChange({ minimumCashReserve: reserve ?? "0" })} />
        <ControlSlider label="Maximum risk score" min={1} max={10} unit="/10" value={plan.maxRiskScore}
          onChange={maxRiskScore => onChange({ maxRiskScore })} />
        <div className={styles.wacc}>
          <ControlSlider label="Cost of capital (WACC)" value={plan.waccPct} min={0} max={30} step={0.25} unit="%"
            onChange={waccPct => onChange({ waccPct })} />
          <button type="button" className="icon-button" disabled={plan.waccPct === defaultWacc}
            onClick={() => onChange({ waccPct: defaultWacc })} aria-label={"Reset WACC to " + defaultWacc + "%"}>
            <RotateCcw size={14} aria-hidden />
          </button>
        </div>
      </div>
      <dl className={styles.facts}>
        <div><dt>{planned ? "Cash after 04 DEBT LAB plan" : demo ? "Closing cash (demo)" : "Verified closing cash"}</dt>
          <dd>{position.cash === null ? <Link href={itemHref("balanceSheet")}>Not verified</Link> : money(position.cash as string | number) + " Cr"}</dd></div>
        <div><dt>Held for continuing projects</dt><dd>{money(committedCash)} Cr</dd></div>
        <div><dt>Available for proposals</dt>
          <dd>{spendable === null ? "Set a budget" : money(spendable) + " Cr"}
            {binding && <span className="muted"> · set by {binding === "budget" ? "budget" : "cash reserve"}</span>}</dd></div>
      </dl>
      <p className={"muted " + styles.footnote}>
        Money expected from project exits is not counted here. It can fund a plan only after it is received.
      </p>
      {debt.active && <p className={styles.priority} role="note"><span className="dot watch" />
        <span><b>Debt repayment comes first.</b> {position.breachedCovenants ? "A covenant is breached" : "DSCR is below 1.25×"}, so a proposal
          must also earn more than the <span className="mono">{pct(debt.ratePct)}</span> charged by {debt.lenderName}.</span></p>}
    </section>
  );
}
