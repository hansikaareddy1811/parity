"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import { ArrowUpRight, Check, TriangleAlert } from "lucide-react";
import { reconcileDebt } from "@/app/actions/data";
import type { Workspace } from "@/lib/workspace";
import { money } from "@/lib/format";
import { profileItems } from "@/lib/readiness";
import styles from "./data.module.css";

const bases = { balance_sheet: "Balance sheet", loan_ledger: "Loan ledger" };
const causes = ["Missing loan facility", "Different reporting periods", "Other outstanding borrowings"];

function DebtGap({ position, companyId, baseline }: {
  position: Workspace["debtPosition"]; companyId: string; baseline: string;
}) {
  const { status, unreconciledDebtDifference: difference, explanation } = position;
  const explained = status === "explained";
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    start(async () => {
      try {
        const result = await reconcileDebt(companyId, { baseline, governs: form.get("governs"), note: form.get("note") });
        setError(result.ok ? "" : result.error);
        if (result.ok) setOpen(false);
      } catch { setError("Could not save. Your explanation is still here."); }
    });
  }
  return <div className={styles.gap} data-status={status}>
    <div className={styles.gapTitle}>
      {explained ? <Check size={16} aria-hidden /> : <TriangleAlert size={16} aria-hidden />}
      <strong>{explained ? "Difference explained" : "Reconciliation required"}</strong>
    </div>
    <dl>
      <div><dt>Balance sheet debt</dt><dd>{money(position.balanceSheetDebt)} Cr</dd></div>
      <div><dt>Verified loan ledger</dt><dd>{money(position.loanLedgerDebt)} Cr</dd></div>
      <div><dt>Difference</dt><dd>{Number(difference) > 0 && "+"}{money(difference)} Cr</dd></div>
    </dl>
    {explained ? <p>
      <b>{bases[position.governs]}</b> figure governs the leverage ratios.
      {explanation?.note && <> “{explanation.note}”</>}
      {explanation && <span className="muted"> Recorded {explanation.resolvedAt.slice(0, 10)}.</span>}
    </p> : <div>
      <p>Both figures are kept as verified. Leverage ratios use the balance sheet until you choose otherwise.</p>
      <p className="muted">Possible causes</p>
      <ul>{causes.map(cause => <li key={cause}>{cause}</li>)}</ul>
    </div>}
    <div className={styles.inline}>
      <Link href="/debt" className="btn">Review loans <ArrowUpRight size={14} aria-hidden /></Link>
      <button type="button" className="btn primary" aria-expanded={open} aria-controls="explain-difference" onClick={() => setOpen(!open)}>
        {explained ? "Edit explanation" : "Resolve / Explain difference"}
      </button>
    </div>
    {open && <form id="explain-difference" onSubmit={submit}>
      <fieldset disabled={pending}>
        <legend>Which figure governs the leverage ratios?</legend>
        {(Object.keys(bases) as (keyof typeof bases)[]).map(basis => <label key={basis}>
          <input type="radio" name="governs" value={basis} defaultChecked={basis === position.governs} />
          {bases[basis]} <span className="mono">{money(basis === "loan_ledger" ? position.loanLedgerDebt : position.balanceSheetDebt)} Cr</span>
        </label>)}
        <label className={styles.note}>Explanation
          <textarea name="note" rows={3} maxLength={500} defaultValue={explanation?.note}
            placeholder="For example, a new working capital facility is not in the ledger yet." /></label>
      </fieldset>
      {error && <p role="alert" className="bad">{error}</p>}
      <div className={styles.inline}>
        <button className="btn primary" disabled={pending}>{pending ? "Saving…" : "Save to audit trail"}</button>
        <button className="btn" type="button" disabled={pending} onClick={() => { setOpen(false); setError(""); }}>Cancel</button>
      </div>
    </form>}
  </div>;
}

export function Reconciliation({ workspace, baseline }: { workspace: Workspace; baseline: string }) {
  const { debtPosition, issues, company } = workspace;
  const { status, balanceSheetDebt } = debtPosition;
  return <>
    {status === "required" || status === "explained"
      ? <DebtGap key={debtPosition.unreconciledDebtDifference} position={debtPosition} companyId={company.id} baseline={baseline} />
      : <p className={styles.message}><span className={"dot " + (status === "balanced" ? "good" : "")} />
        {status === "balanced" ? <span>Balance sheet debt and the loan ledger agree at <b className="mono">{money(balanceSheetDebt)} Cr</b>.</span>
          : workspace.readiness.loanLedger === "not_required" ? "The balance sheet reports no debt, so there is nothing to reconcile."
            : "Debt is compared once the balance sheet and loan ledger are both verified."}</p>}
    {issues.length > 0 && <ul className={styles.issues} aria-label="Data integrity warnings">
      {issues.map(issue => <li key={issue.id}>
        <span className="dot watch" />
        <div><strong>{issue.title}</strong><p>{issue.detail}</p></div>
        <a href={"#" + profileItems[issue.item].hash}>{profileItems[issue.item].label}</a>
      </li>)}
    </ul>}
  </>;
}
