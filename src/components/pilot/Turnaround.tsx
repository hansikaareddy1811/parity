import Link from "next/link";
import { SectionTitle } from "@/components/pilot/Panel";
import type { CashAllocation } from "@/engine/turnaround-plan";
import { money, num } from "@/lib/format";
import { changeNames, changeTone, entryNames, moduleNames, outcomeRows } from "@/lib/plan-copy";
import type { TurnaroundView } from "@/lib/turnaround";
import styles from "./Turnaround.module.css";

const poolStates = {
  clear: ["good", "Fits the cash pool"], below_reserve: ["watch", "Below reserve"], overdrawn: ["bad", "Overdrawn"],
  unverified: ["", "Closing cash not verified"],
} as const;

/** Every source and use of the shared cash, with its running balance. */
export function CashPool({ allocation }: { allocation: CashAllocation }) {
  const [tone, label] = poolStates[allocation.status];
  const rows = allocation.entries.filter(row => row.key === "opening" || Number(row.amount) !== 0);
  return <div>
    <div className={styles.subtitle}><h3>Shared cash pool</h3>
      <span className={styles.state}><span className={"dot " + (tone || "muted")} />{label}</span></div>
    <div className="table-scroll">
      <table className={"ledger " + styles.pool}>
        <caption className="sr-only">Sources and uses of the shared cash pool in INR crores</caption>
        <thead><tr><th scope="col">Source or use</th><th scope="col" className="left">Module</th><th scope="col">Amount</th><th scope="col">Balance</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <td>{entryNames[row.key]}</td><td className="left muted">{moduleNames[row.module]}</td>
          <td>{row.key === "opening" && row.balance === null ? "—" : num(row.amount)}</td>
          <td className={Number(row.balance) < 0 ? "bad" : undefined}>{row.balance === null ? "—" : num(row.balance)}</td>
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={3}>Minimum cash reserve</td><td>{num(allocation.reserve)}</td></tr></tfoot>
      </table>
    </div>
  </div>;
}

/** The verified baseline beside the combined effect of Survival, Capital and Debt Lab. */
export function TurnaroundSummary({ view, demo }: { view: TurnaroundView; demo: boolean }) {
  const { baseline, combined, changes, horizon, allocation, afterHorizon, hasPlan } = view;
  return <section className="panel" id="turnaround" aria-label="Baseline and combined turnaround">
    <SectionTitle title="Baseline vs. Combined Turnaround">
      <span className="eyebrow muted">Projection · {horizon} weeks · INR Cr</span>
    </SectionTitle>
    {hasPlan ? <div className={styles.summary}>
      <div>
        <div className={styles.subtitle}><h3>Projected health</h3></div>
        <div className="table-scroll">
          <table className={"ledger " + styles.outcomes}>
            <caption className="sr-only">Baseline and combined turnaround results</caption>
            <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th><th scope="col">Combined</th><th scope="col" className="left">Change</th></tr></thead>
            <tbody>{outcomeRows(baseline, combined, changes, horizon).map(row => <tr key={row.key}>
              <td>{row.label}</td><td className="muted">{row.before}</td><td>{row.after}</td>
              <td className={"left " + (row.change ? changeTone[row.change] ?? "muted" : "muted")}>{row.change ? changeNames[row.change] : "—"}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>
      <CashPool allocation={allocation} />
    </div> : <p className={styles.empty}>No turnaround step is selected. Release working capital in <Link href="/survival">02 SURVIVAL</Link>, choose
      exits or new projects in <Link href="/capital">03 CAPITAL</Link>, or {demo ? "set" : "save"} new terms in <Link href="/debt">04 DEBT LAB</Link>
      {demo ? "." : <> and select them in <Link href="/survival">02 SURVIVAL</Link>.</>}</p>}
    {hasPlan && <p className={styles.footnote}>The combined result counts working capital released in 02, exits and approved projects in 03, and new terms in 04.
      Ratios and the grade move only with new debt terms. Released cash and sale proceeds change the forecast{Number(afterHorizon) > 0 && <>, and {money(afterHorizon)} Cr
        of exit proceeds arrives after week {horizon}</>}.</p>}
  </section>;
}
