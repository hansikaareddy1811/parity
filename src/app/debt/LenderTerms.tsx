"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { ControlSlider, SectionTitle } from "@/components/pilot/Panel";
import { ValueField } from "@/components/pilot/ValueField";
import type { simulateAvailableDebt } from "@/engine/partial";
import { money, pct } from "@/lib/format";
import { amount, describeTerms, noTerms, percent, type LenderTerms as Terms } from "@/lib/planning";
import type { Workspace } from "@/lib/workspace";
import styles from "./debt.module.css";

type Allocation = ReturnType<typeof simulateAvailableDebt>["allocations"][number];
type Loan = Pick<Workspace["loans"][number], "id" | "lenderName" | "principalOutstanding">;
const isAmount = (text: string) => amount.safeParse(text).success;
const isRate = (text: string) => /^\d+(\.\d+)?$/.test(text) && percent(40).safeParse(Number(text)).success;

function Editor({ terms, row, onChange, onRemove, onCopy }: {
  terms: Terms; row: Allocation; onChange: (terms: Terms) => void; onRemove: () => void; onCopy: (() => void) | null;
}) {
  const set = (next: Partial<Terms>) => onChange({ ...terms, ...next });
  const { relief } = row;
  const shortened = relief && (relief.moratoriumMonths < terms.moratoriumMonths || relief.interestOnlyMonths < terms.interestOnlyMonths);
  return <div className={styles.terms}>
    <div className={styles.levers}>
      <ValueField label="Refinance or consolidation rate" unit="%" optional placeholder="Keep the loan" valid={isRate}
        value={terms.refinanceRatePct === null ? null : String(terms.refinanceRatePct)}
        onChange={rate => set({ refinanceRatePct: rate === null ? null : Number(rate) })} />
      {terms.refinanceRatePct === null
        ? <ControlSlider label="Rate reduction" min={0} max={600} step={25} unit=" bps" value={terms.rateReductionBps}
          onChange={rateReductionBps => set({ rateReductionBps })} />
        : <p className="muted">The refinance rate replaces the current rate, so no rate reduction applies.</p>}
      <ControlSlider label="Extension" min={0} max={60} unit=" months" value={terms.tenureExtensionMonths}
        onChange={tenureExtensionMonths => set({ tenureExtensionMonths })} />
      <ControlSlider label="Moratorium" min={0} max={24} unit=" months" value={terms.moratoriumMonths}
        onChange={moratoriumMonths => set({ moratoriumMonths })} />
      <ControlSlider label="Interest-only period" min={0} max={36} unit=" months" value={terms.interestOnlyMonths}
        onChange={interestOnlyMonths => set({ interestOnlyMonths })} />
      <ControlSlider label="Balloon at maturity" min={0} max={100} step={5} unit="%" value={terms.balloonPct}
        onChange={balloonPct => set({ balloonPct })} />
      <ValueField label="Principal prepayment" unit="₹ Cr" valid={isAmount} value={terms.prepayment} onChange={value => set({ prepayment: value ?? "0" })} />
      <ControlSlider label="Restructuring fee" min={0} max={10} step={0.25} unit="%" value={terms.feePct}
        onChange={feePct => set({ feePct })} />
    </div>
    <dl className={styles.effects} aria-live="polite">
      <div><dt>Monthly service</dt><dd>{money(row.afterMonthlyPayment)} Cr</dd></div>
      {relief && <div><dt>After relief</dt><dd>{money(relief.settledMonthlyPayment)} Cr</dd></div>}
      <div><dt>Remaining term</dt><dd>{row.afterTermMonths} months</dd></div>
      <div><dt>Fee</dt><dd>{money(row.fee)} Cr</dd></div>
      {relief && Number(relief.capitalisedInterest) > 0 && <div><dt>Interest added to the loan</dt><dd>{money(relief.capitalisedInterest)} Cr</dd></div>}
      {relief && Number(relief.balloon) > 0 && <div><dt>Balloon due</dt><dd>{money(relief.balloon)} Cr</dd></div>}
    </dl>
    {shortened && <p className="watch">Relief is shortened to {relief.moratoriumMonths} months without payments and {relief.interestOnlyMonths} months of
      interest only. The loan needs time for at least one full payment.</p>}
    <div className={styles.actions}>
      <button type="button" className="btn" onClick={onRemove}>Use the common terms</button>
      {onCopy && <button type="button" className="btn" onClick={onCopy} title="Prepayment is not copied">Copy to every lender</button>}
    </div>
  </div>;
}

/** Independent terms for each facility. They replace the common terms for that lender only. */
export function LenderTerms({ loans, allocations, facilities, common, onChange }: {
  loans: readonly Loan[]; allocations: readonly Allocation[]; facilities: Readonly<Record<string, Terms>>;
  /** The simulator's common terms for one lender. Own terms start from them. */
  common: (loanId: string) => Partial<Terms>; onChange: (facilities: Record<string, Terms>) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const active = loans.filter(loan => Number(loan.principalOutstanding) > 0);
  const count = active.filter(loan => facilities[loan.id]).length;
  return (
    <section className="panel" aria-label="Terms by lender">
      <SectionTitle title="Terms by lender">
        <span className="eyebrow muted">{count ? count + " of " + active.length + " with their own terms" : "All on the common terms"}</span>
      </SectionTitle>
      <ul className={styles.lenders}>
        {active.map(loan => {
          const own = facilities[loan.id];
          const row = allocations.find(item => item.loanId === loan.id)!;
          const expanded = open === loan.id;
          return <li key={loan.id}>
            <button type="button" className={styles.lenderRow} aria-expanded={expanded} aria-controls={"terms-" + loan.id}
              onClick={() => setOpen(expanded ? null : loan.id)}>
              <ChevronDown size={14} aria-hidden />
              <span><b>{loan.lenderName}</b><small className="muted">{own ? describeTerms(own) : "Common terms"}</small></span>
              <span className="mono">{money(row.beforePrincipal)} Cr<small className="muted">{pct(row.beforeRatePct)}</small></span>
            </button>
            <div id={"terms-" + loan.id} hidden={!expanded}>
              {expanded && (own ? <Editor terms={own} row={row}
                onChange={terms => onChange({ ...facilities, [loan.id]: terms })}
                onRemove={() => onChange(Object.fromEntries(Object.entries(facilities).filter(([id]) => id !== loan.id)))}
                onCopy={active.length > 1 ? () => onChange(Object.fromEntries(active.map(({ id }) =>
                  [id, id === loan.id ? own : { ...own, prepayment: facilities[id]?.prepayment ?? "0" }]))) : null} />
                : <div className={styles.terms}>
                  <p className="muted">This loan follows the common rate cut and extension above. Set its own terms to add a prepayment, a moratorium,
                    an interest-only period, a refinance rate, a balloon or a fee.</p>
                  <div className={styles.actions}><button type="button" className="btn"
                    onClick={() => onChange({ ...facilities, [loan.id]: { ...noTerms, ...common(loan.id) } })}>Set its own terms</button></div>
                </div>)}
            </div>
          </li>;
        })}
      </ul>
    </section>
  );
}
