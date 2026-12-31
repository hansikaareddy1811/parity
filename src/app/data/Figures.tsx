"use client";

import { FileSearch } from "lucide-react";
import {
  asideReason, fiscalDates, fiscalLabel, fiscalYearOf, isMoneyField, rawUnits, roundsToZero, unitOf, type RawUnit,
} from "@/lib/document-normalization";
import { unreadLimit } from "@/lib/covenants";
import { fieldLabel, kinds, optionalFields, type DraftCell, type ReviewRow } from "@/lib/drafts";
import styles from "./review.module.css";

const reasons = {
  prior_year: "Previous year. Select it to add this year to Historical Trends. Your latest year stays active.",
  standalone: "Standalone figures. Left out because this document also has consolidated ones.",
  blank: "No figures yet. This record is included once you enter one.",
};
const controls = ["scope", "periodLabel", "unit"];
export const choices: Record<string, string[]> = {
  isSecured: ["true", "false"], status: ["ongoing", "completed", "discontinued"],
  unit: ["INR crore"], scope: ["consolidated"],
};

export function cellStatus(field: string, cell: DraftCell, changed: boolean) {
  const missing = !cell.value?.trim();
  const required = !optionalFields.includes(field);
  const edited = changed || cell.corrected;
  // Text in a covenant column that is not a usable limit blocks confirmation until it is corrected.
  if (!changed && unreadLimit(field, cell)) return { status: "Check", tone: "bad" };
  return {
    status: missing ? required ? "Missing" : "Optional" : edited ? "Edited" : cell.confidence,
    tone: missing && required ? "bad" : edited ? "ink" : !missing && cell.confidence !== "high" ? "watch" : "muted",
  };
}

export function ValueInput({ field, cell, onChange }: { field: string; cell: DraftCell; onChange: (value: string) => void }) {
  const common = { value: cell.value ?? "", "aria-label": fieldLabel(field) };
  const options = choices[field];
  if (options) return <select {...common} onChange={e => onChange(e.target.value)}>
    <option value="">Select…</option>
    {options.map(value => <option key={value} value={value}>{value === "true" ? "Yes" : value === "false" ? "No" : value}</option>)}
  </select>;
  return <input {...common} onChange={e => onChange(e.target.value)} maxLength={field === "collateralDesc" ? 500 : 120}
    placeholder={field.endsWith("Date") || ["periodStart", "periodEnd"].includes(field) ? "YYYY-MM-DD" : "—"} />;
}

/** One record's figures, each beside the text it was read from. */
export function Figures({ row, rows, original, yearEnd, onChange, onUnit, onInclude, onPage }: {
  row: ReviewRow; rows: ReviewRow[]; original: ReviewRow; yearEnd: string;
  onChange: (values: Record<string, string>) => void; onUnit: (unit: RawUnit) => void;
  onInclude: (included: boolean) => void; onPage: (page: number) => void;
}) {
  const { fields, kind } = row;
  const statement = "periodLabel" in fields;
  const yearEndMonth = Number(yearEnd.slice(0, 2));
  const unit = unitOf(row);
  const printed = Object.entries(fields).some(([key, cell]) => isMoneyField(kind, key) && cell.source?.rawValue);
  const reason = asideReason(row, rows, yearEndMonth);
  const label = fields.periodLabel?.value ?? "";
  const year = fiscalYearOf(label, yearEndMonth);
  const newest = Math.max(year ?? 0, ...rows.map(item => fiscalYearOf(item.fields.periodLabel?.value, yearEndMonth) ?? 0)) || new Date().getFullYear();
  const years = Array.from({ length: 6 }, (_, index) => fiscalLabel(newest + 1 - index));
  const dates = year ? fiscalDates(year, yearEnd) : null;
  const undated = dates && (!fields.periodStart!.value || !fields.periodEnd!.value);

  return <div>
    <label className={styles.include}>
      <input type="checkbox" checked={!row.excluded} onChange={e => onInclude(e.target.checked)} />
      <span><b>Save this record</b>{row.excluded && reason ? " · " + reasons[reason] : row.excluded ? " · Left out of confirmation." : ""}</span>
    </label>
    <div className={styles.controls}>
      {statement && <>
        <label>Scope
          <select aria-label="Scope" value={fields.scope!.value ?? ""} data-missing={!fields.scope!.value} onChange={e => onChange({ scope: e.target.value })}>
            <option value="">Not printed · choose</option>
            <option value="consolidated">Consolidated</option>
            <option value="standalone">Standalone</option>
          </select>
          <Source cell={fields.scope!} name="Scope" onPage={onPage} />
        </label>
        <label>Reporting year
          <select aria-label="Reporting year" value={label} data-missing={!label} onChange={e => {
            const next = fiscalYearOf(e.target.value, yearEndMonth);
            onChange({ periodLabel: e.target.value, ...(next ? fiscalDates(next, yearEnd) : {}) });
          }}>
            <option value="">Not printed · choose</option>
            {!!label && !years.includes(label) && <option>{label}</option>}
            {years.map(value => <option key={value}>{value}</option>)}
          </select>
          <Source cell={fields.periodLabel!} name="Reporting year" onPage={onPage} />
        </label>
      </>}
      <label>Printed unit
        {printed ? <select aria-label="Printed unit" value={unit ?? ""} data-missing={!unit} onChange={e => {
          const next = rawUnits.find(value => value === e.target.value);
          if (next) onUnit(next);
        }}>
          {!unit && <option value="">Not detected · choose</option>}
          {rawUnits.map(value => <option key={value}>{value}</option>)}
        </select> : <span className={styles.fixed}>Enter ₹ crores</span>}
        {statement && printed && <Source cell={fields.unit!} name="Printed unit" onPage={onPage} />}
      </label>
    </div>
    {printed && !unit && <p className={styles.note} role="status"><span className="dot watch" />Choose the unit printed above the table. Values appear once it is known.</p>}
    {fields.scope?.value === "standalone" && !row.excluded && <p className={styles.note} role="status"><span className="dot watch" />
      <span>Parity analyses consolidated figures. Switch the scope only if the company has no group accounts.</span></p>}
    {undated && <p className={styles.note}><span className="dot watch" /><span>Reporting dates are incomplete.</span>
      <button type="button" className="btn" onClick={() => onChange(dates)}>Use {dates.periodStart} to {dates.periodEnd}</button></p>}
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Review extracted fields">
      <table className={"ledger " + styles.figures}>
        <thead><tr><th>{kinds[kind]}</th><th>₹ Cr</th><th>As printed</th><th>Confidence</th><th>Source</th></tr></thead>
        <tbody>{Object.entries(fields).filter(([field]) => !statement || !controls.includes(field)).map(([field, cell]) => {
          const { status, tone } = cellStatus(field, cell, cell.value !== original.fields[field]!.value);
          const { source } = cell;
          const lost = source?.rawValue && source.rawUnit && isMoneyField(kind, field) && roundsToZero(source.rawValue, source.rawUnit);
          return <tr key={field} data-tone={tone}>
            <td>{fieldLabel(field)}</td>
            <td><ValueInput field={field} cell={cell} onChange={value => onChange({ [field]: value })} /></td>
            <td title={source?.snippet || undefined}>
              {source?.rawValue ? <b>{source.rawValue}</b> : <span className="muted">{source ? "Not matched" : "—"}</span>}
              {source?.rawValue && source.rawUnit && <small>{source.rawUnit}</small>}
              {lost && <small className="watch">Rounds to 0.00 Cr</small>}
              {source?.snippet && <span className={styles.snippet}>{source.snippet}</span>}
            </td>
            <td><span className={"dot " + tone} /> {status}</td>
            <td>{source ? <Source cell={cell} name={fieldLabel(field)} onPage={onPage} /> : <span className="muted">—</span>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </div>;
}

function Source({ cell, name, onPage }: { cell: DraftCell; name: string; onPage: (page: number) => void }) {
  if (!cell.source) return null;
  const { pageNumber } = cell.source;
  return <button type="button" className={styles.pill} aria-label={"Show page " + pageNumber + " for " + name} title={cell.location}
    onClick={e => { e.preventDefault(); onPage(pageNumber); }}><FileSearch size={11} aria-hidden />p. {pageNumber}</button>;
}
