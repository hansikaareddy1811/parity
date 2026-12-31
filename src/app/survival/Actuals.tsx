"use client";

import { ArrowRight, Undo2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { SectionTitle } from "@/components/pilot/Panel";
import { ValueField } from "@/components/pilot/ValueField";
import { weekVariance, type Forecast } from "@/engine/forecast";
import type { MoneyDTO } from "@/engine/utils";
import { money, num } from "@/lib/format";
import { maxWeeks } from "@/lib/planning";
import { isAmount, shortDate } from "./WeeklyLedger";
import styles from "./survival.module.css";

/** Receipts above forecast help cash. Outflows above forecast hurt it. */
function Variance({ value, inverse = false }: { value: MoneyDTO; inverse?: boolean }) {
  const amount = Number(value);
  const tone = amount === 0 ? undefined : (amount > 0) !== inverse ? "good" : "bad";
  return <span className={tone}>{amount > 0 ? "+" : ""}{num(value)}</span>;
}

/** Close the first open week with its real cash, and move every projection on by one week. */
export function Actuals({ forecast, onRecord, onUndo }: {
  forecast: Forecast; onRecord: (actual: { receipts: string; outflows: string }) => void; onUndo: () => void;
}) {
  const { completed, weeks } = forecast;
  const [receipts, setReceipts] = useState<string | null>(null);
  const [outflows, setOutflows] = useState<string | null>(null);
  const week = weeks[0]!;
  const actual = receipts !== null && outflows !== null ? { receipts, outflows } : null;
  const expected = weekVariance(week, { receipts: week.inflows, outflows: "0" });
  const variance = actual && weekVariance(week, actual);
  const full = completed.length >= maxWeeks;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!actual || full) return;
    onRecord(actual);
    setReceipts(null);
    setOutflows(null);
  }
  return <section className="panel" aria-label="Actual vs. forecast">
    <SectionTitle title="Actual vs. forecast" count={completed.length}>
      {completed.length > 0 && <button type="button" className="btn" onClick={onUndo}><Undo2 size={13} aria-hidden /> Reopen last week</button>}
    </SectionTitle>
    <form className={styles.actual} onSubmit={submit}>
      <div>
        <span className="eyebrow muted">Week to close</span>
        <strong className="mono">{shortDate(week.weekStart)}</strong>
        <span className="muted">Forecast {money(expected.forecastReceipts)} in, {money(expected.forecastOutflows)} out</span>
      </div>
      <ValueField label="Actual Receipts" unit="₹ Cr" value={receipts} valid={isAmount} optional placeholder={num(expected.forecastReceipts)} onChange={setReceipts} />
      <ValueField label="Actual Outflows" unit="₹ Cr" value={outflows} valid={isAmount} optional placeholder={num(expected.forecastOutflows)} onChange={setOutflows} />
      <div role="status">
        <span className="eyebrow muted">Variance (Actual vs. Forecast)</span>
        {variance ? <span className="mono">Receipts <Variance value={variance.receipts} /> · Outflows <Variance value={variance.outflows} inverse /> · Net <Variance value={variance.net} /></span>
          : <span className="muted">Enter all cash received and paid, including debt service.</span>}
      </div>
      <button className="btn primary" disabled={!actual || full}>Close week and roll forward <ArrowRight size={14} aria-hidden /></button>
    </form>
    {completed.length > 0 && <div className="table-scroll" role="region" aria-label="Completed weeks" tabIndex={0}>
      <table className={"ledger " + styles.ledger}>
        <caption className="sr-only">Actual cash against forecast for each completed week in INR crores</caption>
        <thead><tr><th scope="col">Week of</th><th scope="col">Forecast receipts</th><th scope="col">Actual receipts</th><th scope="col">Variance</th>
          <th scope="col">Forecast outflows</th><th scope="col">Actual outflows</th><th scope="col">Variance</th><th scope="col">Net variance</th><th scope="col">Closing cash</th></tr></thead>
        <tbody>{completed.map(row => <tr key={row.weekStart}>
          <td>{shortDate(row.weekStart)}</td>
          <td className="muted">{num(row.variance.forecastReceipts)}</td><td>{num(row.receipts)}</td><td><Variance value={row.variance.receipts} /></td>
          <td className="muted">{num(row.variance.forecastOutflows)}</td><td>{num(row.outflows)}</td><td><Variance value={row.variance.outflows} inverse /></td>
          <td><Variance value={row.variance.net} /></td>
          <td className={Number(row.closingCash) < 0 ? "bad" : undefined}>{num(row.closingCash)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
