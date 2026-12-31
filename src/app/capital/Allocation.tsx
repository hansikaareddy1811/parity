"use client";

import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { Fragment, useState } from "react";
import { SectionTitle } from "@/components/pilot/Panel";
import type { AllocationDecision, AllocationPlan } from "@/engine/allocation";
import { actionTone, proposalReasons, wholeYears } from "@/lib/capital-copy";
import { money, num, pct } from "@/lib/format";
import { maxProposals, planLimits, type CapitalPlan, type Proposal } from "@/lib/planning";
import { ProposalForm } from "./ProposalForm";
import styles from "./capital.module.css";

const groups = [["approve", "Approve"], ["defer", "Defer"]] as const;
const beyond = "Not within its life";

function Detail({ decision, reasons, onEdit, onRemove }: {
  decision: AllocationDecision; reasons: string[]; onEdit: () => void; onRemove: () => void;
}) {
  const { proposal, npvPerCapital } = decision;
  return <div className={styles.detail}>
    <ul className={styles.reasons}>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
    <dl className={styles.details}>
      <div><dt>Discount rate</dt><dd>{pct(proposal.discountRatePct)}{proposal.usesCompanyWacc && <span className="muted"> · WACC</span>}</dd></div>
      <div><dt>Capex</dt><dd>{money(proposal.capex)} Cr</dd></div>
      <div><dt>Working capital</dt><dd>{money(proposal.workingCapital)} Cr</dd></div>
      <div><dt>Construction</dt><dd>{proposal.rampUpYears ? wholeYears(proposal.rampUpYears) : "None"}</dd></div>
      <div><dt>Operating life</dt><dd>{wholeYears(proposal.lifeYears)}</dd></div>
      <div><dt>NPV per ₹1 invested</dt><dd>{npvPerCapital === null ? "—" : "₹" + num(npvPerCapital)}</dd></div>
      <div><dt>Strategic importance</dt><dd>{proposal.strategicImportance}/10</dd></div>
    </dl>
    <div className="table-scroll" role="region" aria-label={proposal.name + " yearly cash flow"} tabIndex={0}>
      <table className={"ledger " + styles.schedule}>
        <caption className="sr-only">Projected cash flow by year for {proposal.name}</caption>
        <thead><tr><th scope="col">Year</th><th scope="col">Before tax</th><th scope="col">Depreciation</th><th scope="col">Tax</th>
          <th scope="col">Net cash</th><th scope="col">Running total</th></tr></thead>
        <tbody>{proposal.schedule.map(row => <tr key={row.year}>
          <td>{row.year === 0 ? "Today" : row.year}</td><td>{num(row.operatingCash)}</td><td>{num(row.depreciation)}</td><td>{num(row.tax)}</td>
          <td className={Number(row.net) < 0 ? "bad" : undefined}>{num(row.net)}</td><td>{num(row.cumulative)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className={styles.saving}>
      <button type="button" className="btn" onClick={onEdit}><Pencil size={13} aria-hidden /> Edit</button>
      <button type="button" className="btn" onClick={onRemove}><Trash2 size={13} aria-hidden /> Remove</button>
    </div>
  </div>;
}

/** Choose among proposals that have not been approved. The verified ledger is untouched. */
export function Allocation({ plan, allocation, samples, onChange }: {
  plan: CapitalPlan; allocation: AllocationPlan; samples: readonly Proposal[]; onChange: (next: Partial<CapitalPlan>) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, edit] = useState<Proposal | "new" | null>(null);
  const { proposals } = plan;
  const limits = planLimits(plan);
  const full = proposals.length >= maxProposals;

  function submit(proposal: Proposal) {
    onChange({ proposals: proposals.some(row => row.id === proposal.id)
      ? proposals.map(row => row.id === proposal.id ? proposal : row) : [...proposals, proposal] });
    edit(null);
  }
  return (
    <section className="panel" id="allocation" aria-label="Recommended allocation plan">
      <SectionTitle title="Recommended allocation plan" count={proposals.length}>
        <div className={styles.saving}>
          <span className="eyebrow muted">Projection · ₹ Cr</span>
          <button type="button" className="btn" disabled={full} onClick={() => edit("new")}><Plus size={14} aria-hidden /> Add proposal</button>
        </div>
      </SectionTitle>
      {proposals.length ? <>
        <dl className={styles.summary} aria-live="polite" aria-label="Plan totals">
          <div><dt>Capex deployed</dt><dd>{money(allocation.capexDeployed)}</dd>
            {Number(allocation.workingCapitalDeployed) > 0 && <span className="muted">plus {money(allocation.workingCapitalDeployed)} working capital</span>}</div>
          <div><dt>Remaining cash</dt><dd>{money(allocation.remainingCash)}</dd>
            <span className="muted">Reserve {money(plan.minimumCashReserve)}</span></div>
          <div><dt>Portfolio NPV</dt><dd className={allocation.portfolioNpv ? "good" : undefined}>{money(allocation.portfolioNpv)}</dd>
            <span className="muted">Approved proposals only</span></div>
          <div><dt>Weighted risk</dt><dd>{allocation.weightedRisk === null ? "—" : num(allocation.weightedRisk, 1)}<span className="muted">/10</span></dd>
            <span className="muted">Limit {plan.maxRiskScore}/10</span></div>
        </dl>
        <div className="table-scroll" role="region" aria-label="Proposed investments" tabIndex={0}>
          <table className={"ledger " + styles.ledger}>
            <caption className="sr-only">Proposed investments grouped by recommendation</caption>
            <thead><tr>
              <th scope="col">Proposal</th><th scope="col">Capital</th><th scope="col">NPV</th><th scope="col">IRR</th><th scope="col">ROI</th>
              <th scope="col">ROIC</th><th scope="col">Payback</th><th scope="col">Disc. payback</th><th scope="col">Risk</th>
              <th scope="col" className="left">Recommendation</th>
            </tr></thead>
            {groups.map(([action, label]) => {
              const rows = allocation.decisions.filter(row => row.action === action);
              return rows.length > 0 && <tbody key={action} data-action={action}>
                {rows.map(decision => {
                  const { proposal } = decision;
                  const open = expanded === proposal.id;
                  const reasons = proposalReasons(decision, allocation, limits);
                  return <Fragment key={proposal.id}>
                    <tr>
                      <td><button type="button" className={styles.project} aria-expanded={open} aria-controls={"proposal-" + proposal.id}
                        onClick={() => setExpanded(open ? null : proposal.id)}><ChevronDown size={14} aria-hidden /><span>{proposal.name}</span></button></td>
                      <td>{num(proposal.capitalRequired)}</td>
                      <td className={proposal.npv < 0 ? "bad" : undefined}>{num(proposal.npv)}</td>
                      <td title={proposal.irrPct === null ? "No valid rate of return for these cash flows" : undefined}>{pct(proposal.irrPct)}</td>
                      <td>{pct(proposal.roiPct)}</td>
                      <td>{pct(proposal.roicPct)}</td>
                      <td title={proposal.paybackYears === null ? beyond : undefined}>{proposal.paybackYears === null ? "—" : num(proposal.paybackYears, 1) + " yr"}</td>
                      <td title={proposal.discountedPaybackYears === null ? beyond : undefined}>
                        {proposal.discountedPaybackYears === null ? "—" : num(proposal.discountedPaybackYears, 1) + " yr"}</td>
                      <td>{proposal.riskScore}<span className="muted">/10</span></td>
                      <td className="left"><span className={styles.verdict + " " + actionTone[action]}>{label}</span>
                        <span className={styles.reason}>{reasons[0]}</span></td>
                    </tr>
                    <tr id={"proposal-" + proposal.id} hidden={!open}>
                      <td colSpan={10}>{open && <Detail decision={decision} reasons={reasons}
                        onEdit={() => edit(proposals.find(row => row.id === proposal.id)!)}
                        onRemove={() => onChange({ proposals: proposals.filter(row => row.id !== proposal.id) })} />}</td>
                    </tr>
                  </Fragment>;
                })}
              </tbody>;
            })}
          </table>
        </div>
        <p className={"muted " + styles.footnote}>
          {allocation.combinations > 1 ? `${num(allocation.combinations, 0)} combinations tested, ${num(allocation.feasible, 0)} within your limits. ` : ""}
          Each proposal is approved or deferred in full.{full && ` The planner compares up to ${maxProposals} proposals.`}
        </p>
      </> : <div className={styles.empty}>
        <p><b>No proposals yet.</b> Add the investments you are considering. Parity tests every combination against your limits and
          recommends the set that adds the most value.</p>
        {samples.length > 0 && <button type="button" className="btn" onClick={() => onChange({ proposals: samples.map(row => structuredClone(row)) })}>
          Add sample proposals</button>}
      </div>}
      {editing && <ProposalForm proposal={editing === "new" ? null : editing} wacc={plan.waccPct} onSubmit={submit} onClose={() => edit(null)} />}
    </section>
  );
}
