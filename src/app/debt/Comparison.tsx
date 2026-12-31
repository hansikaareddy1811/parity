import { SectionTitle } from "@/components/pilot/Panel";
import type { compareRestructuring, ScenarioOutcome } from "@/engine/restructuring";
import { money, multiple } from "@/lib/format";
import styles from "./debt.module.css";

type Outcomes = ReturnType<typeof compareRestructuring>;
const columns = [["baseline", "Current baseline"], ["rate", "Rate cut"], ["tenure", "Tenure extension"], ["combined", "Combined plan"]] as const;

function extra({ key, extraCost }: ScenarioOutcome) {
  if (key === "baseline") return "—";
  const cost = Number(extraCost);
  return (cost > 0 ? "+" : "") + money(extraCost);
}

/** Short-term relief beside what it costs over the life of the loans. */
export function Comparison({ outcomes, assessed }: { outcomes: Outcomes; assessed: boolean }) {
  const { baseline, combined } = outcomes;
  const balloon = combined && baseline && Number(combined.dueAtMaturity) > Number(baseline.dueAtMaturity);
  const rows: [string, (outcome: ScenarioOutcome) => string, ((outcome: ScenarioOutcome) => string | undefined)?][] = [
    ["Monthly debt service", row => money(row.monthlyDebtService)],
    ["Projected DSCR", row => multiple(row.dscr)],
    ["Breached covenants", row => assessed ? String(row.breachedCovenants) : "Not assessed",
      row => assessed ? row.breachedCovenants ? "bad" : "good" : "muted"],
    ["Total lifetime interest", row => money(row.lifetimeInterest)],
    ["Restructuring and prepayment fees", row => money(row.fees)],
    ...(balloon ? [["Balance due at maturity", (row: ScenarioOutcome) => money(row.dueAtMaturity)] as [string, (row: ScenarioOutcome) => string]] : []),
    ["Lifetime cost against baseline", extra],
  ];
  return (
    <section className="panel" id="comparison" aria-label="Scenario comparison">
      <SectionTitle title="Scenario comparison"><span className="eyebrow muted">Projection · ₹ Cr</span></SectionTitle>
      <div className="table-scroll" role="region" aria-label="Restructuring scenarios side by side" tabIndex={0}>
        <table className={"ledger " + styles.comparison}>
          <thead><tr><th scope="col">Measure</th>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.map(([label, read, tone]) => <tr key={label}>
            <th scope="row">{label}</th>
            {columns.map(([key]) => {
              const outcome = outcomes[key];
              return <td key={key} data-scenario={key} className={outcome ? tone?.(outcome) : "muted"}>{outcome ? read(outcome) : "Not set"}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <p className={"muted " + styles.footnote}>
        {combined ? "" : "Set a rate cut, an extension or one lender's terms above to compare them. "}
        Rate cut and tenure extension show each change on its own. The combined plan adds prepayments, relief periods, balloons and exit proceeds.
        Lifetime interest runs from the reporting close to maturity.
      </p>
    </section>
  );
}
