"use client";

import { ArrowUpRight, FileCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { confirmForecast } from "@/app/actions/data";
import { prefillForecast, sourceOf } from "@/engine/forecast";
import { forecastRecords } from "@/lib/outlook";
import { sourceNames } from "@/lib/plan-copy";
import type { Workspace } from "@/lib/workspace";
import styles from "./data.module.css";

const weeks = Array.from({ length: 13 }, (_, i) => i + 1);
const columns = [["Receipts", "inflows"], ["Operating outflows", "operatingOutflows"], ["Debt service", "debtService"]] as const;
const terms = [["AR", "receivablesDays"], ["Inventory", "inventoryDays"], ["AP", "payablesDays"]] as const;

function Source({ value, derived, contractual = false }: { value: string; derived: string | undefined; contractual?: boolean }) {
  if (value === "") return null;
  const source = sourceOf(value, derived, contractual ? "contractual" : "historical");
  return <span className={styles.source} data-source={source}>{sourceNames[source]}</span>;
}

export function Forecast({ workspace, baseline, open, onToggle }: {
  workspace: Workspace; baseline: string; open: boolean; onToggle: (open: boolean) => void;
}) {
  const { schedule, readiness, company, periodLabel, periodEnd, closingCash } = workspace;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries([
    ...terms.map(([label, field]) => [label, schedule ? String(schedule[field]) : ""]),
    ...weeks.flatMap(week => columns.map(([, field], i) => [week + "-" + i, schedule?.weeklyScheduleJson[week - 1]?.[field] ?? ""])),
  ]));
  const derived = prefillForecast(forecastRecords(workspace), closingCash, workspace.trade);
  // The same keys as `values`. A figure without a verified source stays out, so the field keeps what it holds.
  const verified = Object.fromEntries([
    ...terms.map(([label, field]) => [label, derived?.days[field]?.toString()]),
    ...weeks.flatMap(week => columns.map(([, field], i) => [week + "-" + i, derived?.weeks[week - 1]![field]])),
  ].filter((row): row is [string, string] => row[1] != null));
  const found = Object.keys(verified).length;
  const total = Object.keys(values).length;
  function prefill() {
    setValues(current => ({ ...current, ...verified }));
    setNotice(found === total ? "Every figure is filled from verified records. Check each week before you confirm."
      : found + " of " + total + " figures are filled. Enter the rest by hand, or verify the missing statements first.");
  }
  // 02 SURVIVAL links here with the action already chosen. The address is only known in the browser.
  useEffect(() => {
    if (readiness.cashSchedule !== "verified" && found && new URLSearchParams(window.location.search).has("prefill")) queueMicrotask(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Fill once on arrival. Later edits belong to the reader.
  }, []);
  const first = schedule?.weeklyScheduleJson[0]?.weekStart;
  if (readiness.cashSchedule === "verified") {
    return <p className={styles.message}><span className="dot good" />
      The verified schedule covers 13 weeks from <span className="mono">{first}</span>. It is due for renewal when you confirm a later reporting period.
      <Link href="/survival" className="underline">Adjust open weeks in 02 SURVIVAL <ArrowUpRight size={12} className="inline" aria-hidden /></Link></p>;
  }
  const renewal = readiness.cashSchedule === "renewal";
  const set = (key: string, value: string) => setValues(current => ({ ...current, [key]: value }));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rows = weeks.map(week => Object.fromEntries(columns.map(([, field], i) => [field, values[week + "-" + i]])));
    start(async () => {
      try {
        const result = await confirmForecast(company.id, {
          baseline, weeks: rows, ...Object.fromEntries(terms.map(([label, field]) => [field, Number(values[label])])),
        });
        setError(result.ok ? "" : result.error);
      } catch { setError("Could not save the schedule. Try again."); }
    });
  }
  return <>
    {renewal && <div className={styles.renewal} role="status">
      <span className={styles.badge}>Needs Renewal</span>
      <p>The saved schedule starts <span className="mono">{first}</span>. The {periodLabel} period closed on <span className="mono">{periodEnd}</span>.</p>
      <button type="button" className="btn primary" aria-expanded={open} aria-controls="cash-schedule-form" onClick={() => onToggle(!open)}>Update cash schedule</button>
    </div>}
    <details className={styles.schedule} id="cash-schedule-form" open={open} onToggle={event => onToggle(event.currentTarget.open)}>
      <summary>{renewal ? "Renew the 13-week cash schedule" : "Set up the 13-week cash schedule"}</summary>
      <p>{closingCash === null
        ? "Confirm the balance sheet for the current period first. It supplies opening cash and the start date."
        : "Week 1 starts the day after the close. Opening cash comes from the verified balance sheet. Enter INR crores."}
        {renewal && " The previous figures are filled in below. Check each week before you confirm."}</p>
      <div className={styles.prefill}>
        <button type="button" className="btn" disabled={!found || pending} onClick={prefill}><FileCheck size={14} aria-hidden /> Prefill from Verified Data</button>
        <span role="status" className="muted">{notice || (found ? "Fills " + found + " of " + total + " figures from the verified statements and loan ledger."
          : "Verify the income statement or the loan ledger to fill these figures.")}</span>
        {derived && derived.matured.length > 0 && <span className="watch">No repayment is estimated for {derived.matured.join(", ")}, which has matured.</span>}
      </div>
      <form onSubmit={submit}>
        <fieldset disabled={pending} className={styles.details}>
          {terms.map(([label]) => <label key={label}>{label} days
            <input name={label} aria-label={label + " days"} type="number" required min="0" max="3650" className="mono" value={values[label]}
              onChange={event => set(label, event.target.value)} /><Source value={values[label]!} derived={verified[label]} /></label>)}
        </fieldset>
        <div className={"table-scroll " + styles.review}>
          <table className="ledger">
            <thead><tr><th>Week</th>{columns.map(([label]) => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{weeks.map(week => <tr key={week}>
              <td>{week}</td>{columns.map(([label, field], i) => {
                const key = week + "-" + i;
                return <td key={field}>
                <input aria-label={label + " week " + week} name={key} required disabled={pending}
                  type="number" min="0" step="0.01" className="mono" value={values[key]} onChange={event => set(key, event.target.value)} />
                <Source value={values[key]!} derived={verified[key]} contractual={i === 2} />
              </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
        {error && <p role="alert" className="bad">{error}</p>}
        <button className="btn primary" disabled={pending || closingCash === null}>{pending ? "Saving…" : "Confirm cash schedule"}</button>
      </form>
    </details>
  </>;
}
