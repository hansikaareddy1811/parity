"use client";

import { useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, LockKeyhole, Save } from "lucide-react";
import { reviewDocument } from "@/app/actions/data";
import type { Intake } from "@/db/repository";
import type { ReviewInput } from "@/db/review";
import { ledgerPrincipal } from "@/engine/debt";
import { fieldLabel, kinds, optionalFields, rowName, type ReviewDocument, type ReviewRow } from "@/lib/drafts";
import { money } from "@/lib/format";
import styles from "./data.module.css";

const choices: Record<string, string[]> = {
  isSecured: ["true", "false"], status: ["ongoing", "completed", "discontinued"],
  unit: ["INR crore"], scope: ["consolidated"],
};

function projectedPrincipal(rows: ReviewRow[], loans: Intake["loans"]) {
  const key = (name: string, date: string) => JSON.stringify([name.trim().toLowerCase(), date]);
  const ledger = new Map(loans.map(loan => [key(loan.lenderName, loan.maturityDate), loan]));
  for (const { fields, kind } of rows) {
    if (kind !== "loan") continue;
    const lenderName = fields.lenderName?.value;
    const maturityDate = fields.maturityDate?.value;
    const principalOutstanding = fields.principalOutstanding?.value;
    if (!lenderName || !maturityDate || !principalOutstanding || !/^\d{1,16}(\.\d{1,2})?$/.test(principalOutstanding)) return null;
    ledger.set(key(lenderName, maturityDate), { lenderName, maturityDate, principalOutstanding });
  }
  return ledgerPrincipal(Array.from(ledger.values()));
}

export function Review({ intake, doc, onDone, onDirty, dirty }: {
  intake: Intake; doc: ReviewDocument; dirty: boolean; onDirty: (dirty: boolean) => void;
  onDone: (confirmed: boolean) => void;
}) {
  const [rows, setRows] = useState(doc.rows);
  const [index, setIndex] = useState(0);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const row = rows[index]!;
  const edits: ReviewInput["edits"] = [];
  rows.forEach((item, i) => {
    for (const [field, cell] of Object.entries(item.fields)) {
      if (doc.rows[i]!.fields[field]?.value !== cell.value) {
        edits.push({ rowId: item.id, field, value: cell.value ?? "" });
      }
    }
  });
  const hasLoans = rows.some(item => item.kind === "loan");
  const principal = hasLoans ? projectedPrincipal(rows, intake.loans) : null;
  function change(key: string, value: string) {
    setError("");
    onDirty(true);
    const fields = { ...row.fields, [key]: { ...row.fields[key]!, value: value || null } };
    setRows(rows.map(item => item === row ? { ...row, fields } : item));
  }
  function submit(confirm: boolean) {
    setError("");
    start(async () => {
      try {
        const response = await reviewDocument(intake.company.id, {
          documentId: doc.id, revision: doc.revision, baseline: intake.baseline, edits, confirm,
        });
        if (response.ok) onDone(confirm);
        else setError(response.error);
      } catch { setError("Could not connect. Your unsaved edits are still here."); }
    });
  }

  return (
    <fieldset className={styles.review} disabled={pending}>
      {doc.unreadablePages.length > 0 && (
        <p className={styles.message}><span className="dot watch" />
          No readable text on PDF pages {doc.unreadablePages.join(", ")}. Check for missing figures before confirming.
        </p>
      )}
      <div className={styles.toolbar}>
        <select aria-label="Record to review" value={index} onChange={e => setIndex(Number(e.target.value))}>
          {rows.map((item, i) => <option key={item.id} value={i}>
            {i + 1} · {kinds[item.kind]} / {rowName(item)}
          </option>)}
        </select>
        <div className={styles.inline}>
          <button className="icon-button" disabled={!index} aria-label="Previous record" onClick={() => setIndex(index - 1)}><ChevronLeft size={15}/></button>
          <span className="mono">{index + 1} / {rows.length}</span>
          <button className="icon-button" disabled={index === rows.length - 1} aria-label="Next record" onClick={() => setIndex(index + 1)}><ChevronRight size={15}/></button>
        </div>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Review extracted fields">
        <table className={"ledger " + styles.table}>
          <thead><tr><th>Field · INR Cr</th><th>Reviewed value</th><th>Confidence</th><th>Source excerpt</th><th>Location</th></tr></thead>
          <tbody>{Object.entries(row.fields).map(([field, cell]) => {
            const missing = !cell.value?.trim();
            const required = !optionalFields.includes(field);
            const changed = cell.value !== doc.rows[index]!.fields[field]!.value;
            const status = missing ? required ? "Missing" : "Optional" : changed || cell.corrected ? "Edited" : cell.confidence;
            const tone = missing && required ? "bad" : changed || cell.corrected ? "ink" :
              !missing && cell.confidence !== "high" ? "watch" : "muted";
            const options = choices[field];
            const common = {
              value: cell.value ?? "", "aria-label": fieldLabel(field),
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => change(field, e.target.value),
            };
            return (
              <tr key={row.id + field} data-tone={tone}>
                <td>{fieldLabel(field)}</td>
                <td>{options ? <select {...common}>
                  <option value="">Select…</option>
                  {options.map(value => <option key={value} value={value}>
                    {value === "true" ? "Yes" : value === "false" ? "No" : value}
                  </option>)}
                </select> : <input {...common} maxLength={field === "collateralDesc" ? 500 : 120}
                  placeholder={field.endsWith("Date") || ["periodStart", "periodEnd"].includes(field) ? "YYYY-MM-DD" : "—"} />}</td>
                <td><span className={"dot " + tone} />{status}</td>
                <td>{cell.sourceExcerpt || "—"}</td><td className="muted">{cell.location}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <div className={styles.disclosure}>
        <strong>{rows.length === 1 ? "Confirm this record to update the financial profile."
          : "Confirmation applies to all " + rows.length + " records in this document."}</strong>
        {hasLoans && <p>Loans match by lender and maturity date. New facilities are added. The reviewed ledger sets balance sheet debt to <b className="mono">{principal ? money(principal) + " Cr" : "—"}</b>.</p>}
        {rows.some(r => r.kind === "project") && <p>Matching project names update existing figures and keep their decisions. New projects start in Review.</p>}
        {rows.some(r => r.kind === "balance_sheet") && <p>Closing cash becomes the starting cash in Survival. Total debt must match the loan ledger.</p>}
      </div>
      <div className={styles.footer}>
        <div role="alert" className="bad">{error}</div>
        {dirty && <button className="btn" onClick={() => { setRows(doc.rows); onDirty(false); setError(""); }}>Undo edits</button>}
        <button className="btn" disabled={!edits.length || pending} onClick={() => submit(false)}><Save size={14} /> Save edits</button>
        <button className="btn primary" onClick={() => submit(true)} disabled={pending}>
          <LockKeyhole size={14} />{pending ? "Saving…" : "Confirm & Lock to Financial Profile"}
        </button>
      </div>
    </fieldset>
  );
}
