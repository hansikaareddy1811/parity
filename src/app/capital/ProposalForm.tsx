"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { cleanFigure } from "@/components/pilot/ValueField";
import { evaluateProposal } from "@/engine/investment";
import { years as yearCount } from "@/lib/capital-copy";
import { money, pct } from "@/lib/format";
import { proposalInput, type Proposal } from "@/lib/planning";
import styles from "./capital.module.css";

const maxLife = 30;
type Field = Exclude<keyof Proposal, "id" | "cashFlows"> | "life";
type Draft = Record<Field, string> & { cashFlows: string[] };

const help: Record<Field | "cashFlows", string> = {
  name: "Enter a name of up to 80 characters.",
  initialCapex: "Enter an amount in ₹ Cr. Capex and working capital cannot both be zero.",
  workingCapital: "Enter an amount in ₹ Cr, or leave it blank.",
  terminalValue: "Enter an amount in ₹ Cr, or leave it blank.",
  discountRatePct: "Enter 0 to 60%, or leave it blank to use the company WACC.",
  taxRatePct: "Enter 0 to 60%.",
  depreciationRatePct: "Enter 0 to 100%.",
  rampUpYears: "Enter 0 to 10 whole years.",
  life: "Enter 1 to 30 whole years.",
  riskScore: "Enter a whole number from 1 to 10.",
  strategicImportance: "Enter a whole number from 1 to 10.",
  cashFlows: "Enter an amount in ₹ Cr for every operating year. Use a minus sign for an outflow.",
};

function draftOf(proposal: Proposal | null): Draft {
  const flows = proposal?.cashFlows ?? [];
  return {
    name: proposal?.name ?? "", initialCapex: proposal?.initialCapex ?? "", workingCapital: proposal?.workingCapital ?? "",
    terminalValue: proposal?.terminalValue ?? "", discountRatePct: String(proposal?.discountRatePct ?? ""),
    taxRatePct: String(proposal?.taxRatePct ?? 25), depreciationRatePct: String(proposal?.depreciationRatePct ?? 10),
    rampUpYears: String(proposal?.rampUpYears ?? 0), life: String(flows.length || 5),
    riskScore: String(proposal?.riskScore ?? 5), strategicImportance: String(proposal?.strategicImportance ?? 5),
    // Keep every year in memory, so a shorter life can be undone without retyping.
    cashFlows: Array.from({ length: maxLife }, (_, index) => flows[index] ?? ""),
  };
}

const figure = (value: string) => value.trim() ? Number(cleanFigure(value)) : NaN;
function lifeOf(value: string) {
  const life = figure(value);
  return Number.isInteger(life) && life >= 1 && life <= maxLife ? life : null;
}

function read(draft: Draft, id: string) {
  const life = lifeOf(draft.life);
  const result = proposalInput.safeParse({
    id, name: draft.name, initialCapex: cleanFigure(draft.initialCapex),
    workingCapital: cleanFigure(draft.workingCapital) || "0", terminalValue: cleanFigure(draft.terminalValue) || "0",
    cashFlows: draft.cashFlows.slice(0, life ?? 1).map(cleanFigure), rampUpYears: figure(draft.rampUpYears),
    discountRatePct: draft.discountRatePct.trim() ? figure(draft.discountRatePct) : null,
    taxRatePct: figure(draft.taxRatePct), depreciationRatePct: figure(draft.depreciationRatePct),
    riskScore: figure(draft.riskScore), strategicImportance: figure(draft.strategicImportance),
  });
  const errors = new Set(result.error?.issues.map(issue => String(issue.path[0])));
  if (!life) errors.add("life");
  return { proposal: errors.size ? null : result.data ?? null, errors, badYears: new Set(result.error?.issues.map(issue => issue.path[1])) };
}

function Preview({ proposal, wacc }: { proposal: Proposal | null; wacc: number }) {
  if (!proposal) return <p className={"muted " + styles.preview}>Fill in the fields above to see the projected return.</p>;
  const result = evaluateProposal(proposal, wacc);
  const beyond = "Not within its life";
  return <dl className={styles.preview} aria-label="Projected return">
    <div><dt>NPV at {pct(result.discountRatePct)}</dt><dd className={result.npv < 0 ? "bad" : undefined}>{money(result.npv)} Cr</dd></div>
    <div><dt>IRR</dt><dd>{pct(result.irrPct)}</dd></div>
    <div><dt>ROI</dt><dd>{pct(result.roiPct)}</dd></div>
    <div><dt>ROIC</dt><dd>{pct(result.roicPct)}</dd></div>
    <div><dt>Payback</dt><dd>{yearCount(result.paybackYears, beyond)}</dd></div>
    <div><dt>Discounted payback</dt><dd>{yearCount(result.discountedPaybackYears, beyond)}</dd></div>
  </dl>;
}

/** Enter one proposal. Nothing reaches the verified project ledger. */
export function ProposalForm({ proposal, wacc, onSubmit, onClose }: {
  proposal: Proposal | null; wacc: number; onSubmit: (proposal: Proposal) => void; onClose: () => void;
}) {
  const [id] = useState(() => proposal?.id ?? crypto.randomUUID());
  const [draft, setDraft] = useState(() => draftOf(proposal));
  const [tried, setTried] = useState(false);
  const { proposal: parsed, errors, badYears } = read(draft, id);
  const life = lifeOf(draft.life) ?? 1;
  const start = Number.isInteger(figure(draft.rampUpYears)) ? figure(draft.rampUpYears) : 0;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (parsed) onSubmit(parsed);
    else (event.currentTarget.querySelector<HTMLElement>('[data-error="true"] input, input[data-error="true"]'))?.focus();
  }
  const input = (field: Field, label: string, unit?: string, placeholder?: string) => {
    const wrong = errors.has(field);
    return <label data-error={wrong || undefined}>
      <span>{label}{unit && <span className="muted"> {unit}</span>}</span>
      <input value={draft[field]} placeholder={placeholder} inputMode={field === "name" ? "text" : "decimal"} autoComplete="off"
        maxLength={field === "name" ? 80 : 16} aria-invalid={(tried && wrong) || undefined}
        onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
      {tried && wrong && <small className="bad">{help[field]}</small>}
    </label>;
  };

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.dialog}>
          <Dialog.Title>{proposal ? "Edit proposal" : "Add a proposal"}</Dialog.Title>
          <Dialog.Description className="muted">Amounts are in ₹ Cr. A proposal is an assumption and never changes the verified project ledger.</Dialog.Description>
          <form onSubmit={submit} noValidate>
            <fieldset>
              <legend className="eyebrow">Investment</legend>
              <div className={styles.fields}>
                <div className={styles.wide}>{input("name", "Project name")}</div>
                {input("initialCapex", "Initial capex", "₹ Cr")}
                {input("workingCapital", "Working capital", "₹ Cr", "0")}
                {input("terminalValue", "Terminal value", "₹ Cr", "0")}
                {input("rampUpYears", "Construction and ramp-up", "years")}
              </div>
            </fieldset>
            <fieldset>
              <legend className="eyebrow">Operating cash flow before tax</legend>
              <div className={styles.fields}>
                {input("life", "Operating life", "years")}
                <button type="button" className="btn" disabled={!draft.cashFlows[0]?.trim() || life < 2}
                  onClick={() => setDraft({ ...draft, cashFlows: draft.cashFlows.map((flow, index) => index < life ? draft.cashFlows[0]! : flow) })}>
                  Copy the first year to every year
                </button>
              </div>
              <div className={styles.flows}>
                {draft.cashFlows.slice(0, life).map((flow, index) => <label key={index}>
                  <span>Year {start + index + 1}</span>
                  <input value={flow} inputMode="decimal" autoComplete="off" maxLength={16} data-error={badYears.has(index) || undefined}
                    aria-invalid={(tried && badYears.has(index)) || undefined}
                    onChange={event => setDraft({ ...draft, cashFlows: draft.cashFlows.map((row, at) => at === index ? event.target.value : row) })} />
                </label>)}
              </div>
              {tried && errors.has("cashFlows") && <small className="bad">{help.cashFlows}</small>}
            </fieldset>
            <fieldset>
              <legend className="eyebrow">Rates and scores</legend>
              <div className={styles.fields}>
                {input("discountRatePct", "Discount rate", "%", "WACC " + wacc)}
                {input("taxRatePct", "Tax rate", "%")}
                {input("depreciationRatePct", "Depreciation", "% of capex a year")}
                {input("riskScore", "Risk score", "1–10")}
                {input("strategicImportance", "Strategic importance", "1–10")}
              </div>
            </fieldset>
            <Preview proposal={parsed} wacc={wacc} />
            <div className={styles.actions}>
              {tried && !parsed && <span role="alert" className="bad">Check the marked fields.</span>}
              <Dialog.Close type="button" className="btn">Cancel</Dialog.Close>
              <button type="submit" className="btn primary">{proposal ? "Update proposal" : "Add proposal"}</button>
            </div>
          </form>
          <Dialog.Close className={"icon-button " + styles.close} aria-label="Close dialog"><X size={18} /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
