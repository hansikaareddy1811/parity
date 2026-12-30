"use client";

import { useState, useTransition, type FormEvent } from "react";
import { confirmForecast } from "@/app/actions/data";
import type { Intake } from "@/db/repository";
import styles from "./data.module.css";

const weeks = Array.from({ length: 13 }, (_, i) => i + 1);
const columns = ["Receipts", "Operating outflows", "Debt service"];

export function Forecast({ intake }: { intake: Intake }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rows = weeks.map(week => ({
      inflows: form.get(week + "-0"), operatingOutflows: form.get(week + "-1"), debtService: form.get(week + "-2"),
    }));
    start(async () => {
      try {
        const result = await confirmForecast(intake.company.id, {
          baseline: intake.baseline, receivablesDays: Number(form.get("AR")), inventoryDays: Number(form.get("Inventory")),
          payablesDays: Number(form.get("AP")), weeks: rows,
        });
        setError(result.ok ? "" : result.error);
      } catch { setError("Could not save the schedule. Try again."); }
    });
  }
  return <details className={styles.account}>
    <summary>Set up the 13-week cash schedule</summary>
    <p>Confirm the balance sheet, income statement, cash flow and any outstanding loans first. Week 1 starts the day after the close. Opening cash comes from the verified balance sheet. Enter INR crores.</p>
    <form onSubmit={submit}>
      <fieldset disabled={pending} className={styles.details}>
        {["AR", "Inventory", "AP"].map(label => <label key={label}>{label} days
          <input name={label} type="number" required min="0" max="3650" className="mono" /></label>)}
      </fieldset>
      <div className={"table-scroll " + styles.review}>
        <table className="ledger">
          <thead><tr><th>Week</th>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{weeks.map(w => <tr key={w}>
            <td>{w}</td>{columns.map((c, i) => <td key={c}>
              <input aria-label={c + " week " + w} name={w + "-" + i} required disabled={pending}
                type="number" min="0" step="0.01" className="mono" />
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {error && <p role="alert" className="bad">{error}</p>}
      <button className="btn primary" disabled={pending}>{pending ? "Saving…" : "Confirm cash schedule"}</button>
    </form>
  </details>;
}
