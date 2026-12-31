"use client";

import { ChevronDown, Pencil, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { SectionTitle } from "@/components/pilot/Panel";
import { ValueField } from "@/components/pilot/ValueField";
import type { ForecastSource, ForecastWeek } from "@/engine/forecast";
import type { SurvivalResult } from "@/engine/survival";
import { num } from "@/lib/format";
import { sourceNames } from "@/lib/plan-copy";
import { amount, type ForecastPlan } from "@/lib/planning";
import styles from "./survival.module.css";

const dates = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
export const shortDate = (iso: string) => dates.format(new Date(iso));
export const isAmount = (text: string) => amount.safeParse(text).success;
const weekName = (week: number) => "W" + String(week).padStart(2, "0");

function Flow({ value, source }: { value: number; source: ForecastSource }) {
  return <td><span className={styles.flow}>{num(value)}<span className={styles.source} data-source={source}>{sourceNames[source]}</span></span></td>;
}

/** The open weeks. The source tag describes the forecast figure, before any liquidity control. */
export function WeeklyLedger({ weeks, result, changed, edits, onEdits }: {
  weeks: ForecastWeek[]; result: SurvivalResult; changed: boolean; edits: ForecastPlan["edits"]; onEdits: (edits: ForecastPlan["edits"]) => void;
}) {
  const [selected, select] = useState(weeks[0]!.weekStart);
  const editor = useRef<HTMLDivElement>(null);
  const row = weeks.find(week => week.weekStart === selected) ?? weeks[0]!;
  const edited = edits[row.weekStart];
  const { adjustedDayZeroWeek } = result;

  function edit(next: { inflows?: string; operatingOutflows?: string }) {
    onEdits({ ...edits, [row.weekStart]: { ...edited, ...next } });
  }
  function restore() {
    onEdits(Object.fromEntries(Object.entries(edits).filter(([start]) => start !== row.weekStart)));
  }
  function open(start: string) {
    select(start);
    editor.current?.scrollIntoView({ block: "nearest" });
    editor.current?.querySelector("input")?.focus({ preventScroll: true });
  }
  return <section className="panel" aria-label="Weekly cash ledger">
    <SectionTitle title="Weekly cash ledger">
      <span className="eyebrow muted">{changed ? "Adjusted flows" : "Baseline"} · ₹ Cr</span>
    </SectionTitle>
    <div className={styles.editor} ref={editor} role="group" aria-label="Edit a week">
      <label className={styles.weekPicker}>Week to edit
        <span className={styles.select}><select value={row.weekStart} onChange={event => select(event.target.value)}>
          {weeks.map(week => <option key={week.weekStart} value={week.weekStart}>{weekName(week.week)} · {shortDate(week.weekStart)}</option>)}
        </select><ChevronDown size={13} aria-hidden /></span>
      </label>
      <ValueField key={"in" + row.weekStart} label="Receipts" unit="₹ Cr" value={row.inflows} valid={isAmount}
        onChange={value => { if (value !== null) edit({ inflows: value }); }} />
      <ValueField key={"out" + row.weekStart} label="Operating outflows" unit="₹ Cr" value={row.operatingOutflows} valid={isAmount}
        onChange={value => { if (value !== null) edit({ operatingOutflows: value }); }} />
      <button type="button" className="btn" disabled={!edited} onClick={restore}><RotateCcw size={13} aria-hidden /> Undo this week’s edits</button>
      <p className="muted">Debt service comes from the loan ledger or the plan in 04 DEBT LAB.</p>
    </div>
    <div className={"table-scroll " + styles.weeks} data-long={weeks.length > 13} role="region" aria-label="Weekly forecast" tabIndex={0}>
      <table className={"ledger " + styles.ledger}>
        <caption className="sr-only">Weekly cash flows and closing balances in INR crores</caption>
        <thead>
          <tr>
            <th scope="col">Week</th>
            <th scope="col">Inflow</th>
            <th scope="col">Outflow</th>
            <th scope="col">Debt service</th>
            <th scope="col">Net cash flow</th>
            <th scope="col">Base close</th>
            <th scope="col">Adjusted close</th>
          </tr>
        </thead>
        <tbody>
          {result.adjustedWeeks.map((flow, index) => {
            const { weekStart, sources } = weeks[index]!;
            return <tr key={weekStart} data-shortfall={flow.week === adjustedDayZeroWeek}>
              <td>
                <button type="button" className={styles.week} aria-label={"Edit week " + flow.week} onClick={() => open(weekStart)}>
                  {weekName(flow.week)} <Pencil size={11} aria-hidden /></button>
                <span className={"muted " + styles.date}>{shortDate(weekStart)}</span>
                {flow.week === adjustedDayZeroWeek && <span className="bad eyebrow">Day Zero</span>}
              </td>
              <Flow value={flow.inflow} source={sources.inflows} />
              <Flow value={flow.outflow} source={sources.operatingOutflows} />
              <Flow value={flow.debtService} source={sources.debtService} />
              <td>{num(flow.netCashFlow)}</td>
              <td className="muted">{num(result.weeks[index]!.endingCash)}</td>
              <td className={flow.endingCash < 0 ? "bad" : undefined}>{num(flow.endingCash)}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </section>;
}
