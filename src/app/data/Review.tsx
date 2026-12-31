"use client";

import dynamic from "next/dynamic";
import { useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, LockKeyhole, Save } from "lucide-react";
import { reviewDocument } from "@/app/actions/data";
import type { Intake } from "@/db/repository";
import type { ReviewInput } from "@/db/review";
import { ledgerPrincipal } from "@/engine/debt";
import { applyUnit, hasFigures, unitOf, type RawUnit } from "@/lib/document-normalization";
import { formatPages } from "@/lib/document-reading";
import { fieldLabel, kinds, rowName, type ReviewDocument, type ReviewRow } from "@/lib/drafts";
import { money } from "@/lib/format";
import { cellStatus, Figures, ValueInput } from "./Figures";
import styles from "./data.module.css";
import side from "./review.module.css";

// PDF.js and canvas exist only in the browser.
const DocumentViewer = dynamic(() => import("./DocumentViewer"), {
  ssr: false, loading: () => <div className={side.viewer} role="status"><p className={side.unavailable}>Loading document…</p></div>,
});

function projectedPrincipal(rows: ReviewRow[], loans: Intake["loans"]) {
  const key = (name: string, date: string) => JSON.stringify([name.trim().toLowerCase(), date]);
  const ledger = new Map(loans.map(loan => [key(loan.lenderName, loan.maturityDate), loan]));
  for (const { fields, kind, excluded } of rows) {
    if (kind !== "loan" || excluded) continue;
    const lenderName = fields.lenderName?.value;
    const maturityDate = fields.maturityDate?.value;
    const principalOutstanding = fields.principalOutstanding?.value;
    if (!lenderName || !maturityDate || !principalOutstanding || !/^\d{1,16}(\.\d{1,2})?$/.test(principalOutstanding)) return null;
    ledger.set(key(lenderName, maturityDate), { lenderName, maturityDate, principalOutstanding });
  }
  return ledgerPrincipal(Array.from(ledger.values()));
}

const firstPage = (row: ReviewRow) => Object.values(row.fields).find(cell => cell.source)?.source?.pageNumber ?? 1;

export function Review({ intake, doc, onDone, onDirty, dirty }: {
  intake: Intake; doc: ReviewDocument; dirty: boolean; onDirty: (dirty: boolean) => void;
  onDone: (confirmed: boolean) => void;
}) {
  const [rows, setRows] = useState(doc.rows);
  const [index, setIndex] = useState(0);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [page, setPage] = useState(() => firstPage(doc.rows[0]!));
  const [units, setUnits] = useState<Record<string, RawUnit>>({});
  const row = rows[index]!;
  // Compare against the printed amounts in the chosen unit, so a unit change is not mistaken for an edit.
  const converted = (item: ReviewRow, chosen = units) => chosen[item.id] ? applyUnit(item, chosen[item.id]!) : item;
  const original = converted(doc.rows[index]!);
  const edits: ReviewInput["edits"] = [];
  rows.forEach((item, i) => {
    const base = converted(doc.rows[i]!);
    for (const [field, cell] of Object.entries(item.fields)) {
      if (base.fields[field]?.value !== cell.value) {
        edits.push({ rowId: item.id, field, value: cell.value ?? "" });
      }
    }
  });
  const included = rows.filter(item => !item.excluded);
  const changed = edits.length > 0 || Object.keys(units).length > 0
    || rows.some((item, i) => !!item.excluded !== !!doc.rows[i]!.excluded);
  const hasLoans = included.some(item => item.kind === "loan");
  const principal = hasLoans ? projectedPrincipal(rows, intake.loans) : null;
  function replace(next: ReviewRow) {
    setError("");
    onDirty(true);
    setRows(rows.map(item => item === row ? next : item));
  }
  function change(values: Record<string, string>) {
    const fields = { ...row.fields };
    for (const [key, value] of Object.entries(values)) fields[key] = { ...fields[key]!, value: value || null };
    const next = { ...row, fields };
    // Typing the first figure into an empty statement means it should be saved.
    replace({ ...next, excluded: row.excluded && !(!hasFigures(row) && hasFigures(next)) });
  }
  // Records read under the same unit share one heading, so correct them together.
  function changeUnit(unit: RawUnit) {
    const current = unitOf(row);
    const chosen = { ...units };
    const next = rows.map((item, i) => {
      if (item !== row && (unitOf(item) !== current || item.kind !== row.kind && !("periodLabel" in item.fields && "periodLabel" in row.fields))) return item;
      const before = converted(doc.rows[i]!);
      if (unitOf(doc.rows[i]!) === unit) delete chosen[item.id];
      else chosen[item.id] = unit;
      const after = converted(doc.rows[i]!, chosen);
      return { ...item, fields: Object.fromEntries(Object.entries(item.fields).map(([key, cell]) =>
        [key, cell.value === before.fields[key]!.value ? after.fields[key]! : { ...after.fields[key]!, value: cell.value }])) };
    });
    setError("");
    onDirty(true);
    setUnits(chosen);
    setRows(next);
  }
  function select(next: number) {
    setIndex(next);
    setPage(firstPage(rows[next]!));
  }
  function undo() {
    setRows(doc.rows);
    setUnits({});
    onDirty(false);
    setError("");
  }
  function submit(confirm: boolean) {
    setError("");
    start(async () => {
      try {
        const response = await reviewDocument(intake.company.id, {
          documentId: doc.id, revision: doc.revision, baseline: intake.baseline, edits, confirm,
          units: Object.entries(units).map(([rowId, unit]) => ({ rowId, unit })),
          excluded: rows.filter(item => item.excluded).map(item => item.id),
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
          No readable text on PDF pages {formatPages(doc.unreadablePages)}. Check for missing figures before confirming.
        </p>
      )}
      {doc.notes.map(note => <p key={note} className={styles.message}><span className="dot watch" />{note}</p>)}
      <div className={styles.toolbar}>
        <select aria-label="Record to review" value={index} onChange={e => select(Number(e.target.value))}>
          {rows.map((item, i) => <option key={item.id} value={i}>
            {i + 1} · {kinds[item.kind]} / {rowName(item)}{item.fields.scope?.value === "standalone" ? " · Standalone" : ""}{item.excluded ? " · left out" : ""}
          </option>)}
        </select>
        <div className={styles.inline}>
          <button className="icon-button" disabled={!index} aria-label="Previous record" onClick={() => select(index - 1)}><ChevronLeft size={15}/></button>
          <span className="mono">{index + 1} / {rows.length}</span>
          <button className="icon-button" disabled={index === rows.length - 1} aria-label="Next record" onClick={() => select(index + 1)}><ChevronRight size={15}/></button>
        </div>
      </div>
      {doc.isPdf ? <div className={side.workspace}>
        <DocumentViewer documentId={doc.id} fileName={doc.fileName} methods={doc.methods} page={page} onPage={setPage} />
        <Figures key={row.id} row={row} rows={rows} original={original} yearEnd={intake.company.fiscalYearEnd}
          onChange={change} onUnit={changeUnit} onPage={setPage} onInclude={value => replace({ ...row, excluded: !value })} />
      </div> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Review extracted fields">
        <table className={"ledger " + styles.table}>
          <thead><tr><th>Field · INR Cr</th><th>Reviewed value</th><th>Confidence</th><th>Source excerpt</th><th>Location</th></tr></thead>
          <tbody>{Object.entries(row.fields).map(([field, cell]) => {
            const { status, tone } = cellStatus(field, cell, cell.value !== original.fields[field]!.value);
            return (
              <tr key={row.id + field} data-tone={tone}>
                <td>{fieldLabel(field)}</td>
                <td><ValueInput field={field} cell={cell} onChange={value => change({ [field]: value })} /></td>
                <td><span className={"dot " + tone} />{status}</td>
                <td>{cell.sourceExcerpt || "—"}</td><td className="muted">{cell.location}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>}
      <div className={styles.disclosure}>
        <strong>{!included.length ? "Choose at least one record to save."
          : rows.length === 1 ? "Confirm this record to update the financial profile."
            : included.length === rows.length ? "Confirmation applies to all " + rows.length + " records in this document."
              : "Confirmation saves " + included.length + " of " + rows.length + " records. The rest are not added to the profile."}</strong>
        {hasLoans && <p>Loans match by lender and maturity date. New facilities are added. The ledger will total <b className="mono">{principal ? money(principal) + " Cr" : "—"}</b>. Balance sheet debt stays as reported.</p>}
        {included.some(r => r.kind === "project") && <p>Matching project names update existing figures and keep their decisions. New projects start in Review.</p>}
        {included.some(r => r.kind === "balance_sheet") && <p>Closing cash becomes the starting cash in Survival when the schedule covers this period. A later period marks the schedule for renewal. Any gap to the loan ledger appears in Financial Reconciliation.</p>}
      </div>
      <div className={styles.footer}>
        <div role="alert" className="bad">{error}</div>
        {dirty && <button className="btn" onClick={undo}>Undo edits</button>}
        <button className="btn" disabled={!changed || pending} onClick={() => submit(false)}><Save size={14} /> Save edits</button>
        <button className="btn primary" onClick={() => submit(true)} disabled={pending || !included.length}>
          <LockKeyhole size={14} />{pending ? "Saving…" : "Confirm & Lock to Financial Profile"}
        </button>
      </div>
    </fieldset>
  );
}
