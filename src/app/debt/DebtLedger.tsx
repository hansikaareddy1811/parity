import * as Tabs from "@radix-ui/react-tabs";
import { ArrowRight, Check, LockKeyhole, LockKeyholeOpen } from "lucide-react";
import type { simulateDebt } from "@/engine/debt";
import { covenantMultiple, money, pct } from "@/lib/format";
import type { Workspace } from "@/lib/workspace";
import styles from "./debt.module.css";

type Impact = ReturnType<typeof simulateDebt>;
type LedgerProps = { loans: Workspace["loans"]; impact: Impact };
const maturityDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
});
const metricNames = {
  DSCR: "DSCR",
  DEBT_TO_EQUITY: "Debt to equity",
  CURRENT_RATIO: "Current ratio",
  INTEREST_COVERAGE: "Interest coverage",
};

function Pair({ before, after }: { before: string; after: string }) {
  return (
    <span className={styles.pair}>
      <span className="muted"><span className="sr-only">Before </span>{before}</span>
      <ArrowRight size={12} aria-hidden />
      <span><span className="sr-only">After </span>{after}</span>
    </span>
  );
}

function Maturities({ loans, impact }: LedgerProps) {
  const { before, after, allocations } = impact;
  const terms = new Map(allocations.map((item) => [item.loanId, item]));
  const ordered = [...loans].sort((a, b) => a.maturityDate.localeCompare(b.maturityDate));
  return (
    <div className="table-scroll" role="region" aria-label="Loan maturity ledger" tabIndex={0}>
      <table className={`ledger ${styles.loans}`}>
        <thead>
          <tr>
            <th scope="col">Lender & collateral</th>
            <th scope="col">Original maturity</th>
            <th scope="col">Interest rate</th>
            <th scope="col">Paydown</th>
            <th scope="col">Principal</th>
            <th scope="col">Monthly service</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((loan) => {
            const row = terms.get(loan.id)!;
            return (
              <tr key={loan.id}>
                <td>
                  <div className={styles.lender}>{loan.lenderName}</div>
                  <span className={styles.security}>
                    {loan.isSecured ? <LockKeyhole size={12} /> : <LockKeyholeOpen size={12} />}
                    {loan.isSecured ? loan.collateralDesc || "Secured" : "Unsecured"}
                  </span>
                </td>
                <td><time dateTime={loan.maturityDate}>{maturityDate.format(new Date(loan.maturityDate))}</time></td>
                <td><Pair before={pct(row.beforeRatePct)} after={pct(row.afterRatePct)} /></td>
                <td>{money(row.principalPaydown)}</td>
                <td><Pair before={money(row.beforePrincipal)} after={money(row.afterPrincipal)} /></td>
                <td><Pair before={money(row.beforeMonthlyPayment)} after={money(row.afterMonthlyPayment)} /></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td>Loan book</td>
            <td>—</td>
            <td><Pair before={pct(before.weightedAvgInterestPct)} after={pct(after.weightedAvgInterestPct)} /></td>
            <td>{money(impact.appliedPaydown)}</td>
            <td><Pair before={money(before.totalDebt)} after={money(after.totalDebt)} /></td>
            <td><Pair before={money(before.monthlyDebtService)} after={money(after.monthlyDebtService)} /></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CovenantStatus({ status }: { status: "pass" | "breach" }) {
  return <span className={`${styles.status} ${status === "pass" ? "good" : "bad"}`}>{status}</span>;
}

function Covenants({ impact }: { impact: Impact }) {
  if (!impact.covenants.length) return <p className={styles.notice}>No verified covenants on file.</p>;
  return (
    <div className="table-scroll" role="region" aria-label="Covenant breach monitor" tabIndex={0}>
      <table className={`ledger ${styles.covenants}`}>
        <thead>
          <tr>
            <th scope="col">Lender</th>
            <th scope="col" className="left">Covenant</th>
            <th scope="col">Threshold</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
            <th scope="col" className="left">Status</th>
            <th scope="col" aria-label="Cured covenants" />
          </tr>
        </thead>
        <tbody>
          {impact.covenants.map((item, index) => (
            <tr key={`${item.loanId}-${item.metric}-${index}`}>
              <td><div className={styles.lender}>{item.loanName}</div></td>
              <td className="left">{metricNames[item.metric]}</td>
              <td>{item.operator === "GTE" ? "≥" : "≤"} {covenantMultiple(item.threshold)}</td>
              <td>{covenantMultiple(item.beforeValue, item.threshold, item.beforeStatus === "breach" ? item.operator : undefined)}</td>
              <td>{covenantMultiple(item.afterValue, item.threshold, item.afterStatus === "breach" ? item.operator : undefined)}</td>
              <td className="left">
                <div className={styles.statusPair}>
                  <CovenantStatus status={item.beforeStatus} />
                  <ArrowRight size={14} className="muted" aria-label="becomes" />
                  <CovenantStatus status={item.afterStatus} />
                </div>
                {item.afterReason === "debt_paid_off" && <span className={styles.reason}>Debt repaid</span>}
                {(item.beforeReason === "unavailable" || item.afterReason === "unavailable") &&
                  <span className={styles.reason}>Unavailable ratio · review required</span>}
              </td>
              <td>
                {item.cured && <span className={styles.cured}><Check size={12} /> Cured</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DebtLedger({ loans, impact }: LedgerProps) {
  return (
    <Tabs.Root className="panel" defaultValue="loans">
      <div className={styles.ledgerHeader}>
        <Tabs.List className="tabs" aria-label="Debt ledgers">
          <Tabs.Trigger value="loans">Loan Maturity Ledger</Tabs.Trigger>
          <Tabs.Trigger value="covenants">Covenant Breach Monitor</Tabs.Trigger>
        </Tabs.List>
        <span className="eyebrow muted">Before → After</span>
      </div>
      <Tabs.Content value="loans">
        {loans.length ? <Maturities loans={loans} impact={impact} /> :
          <p className={styles.notice}>No verified loans on file.</p>}
      </Tabs.Content>
      <Tabs.Content value="covenants"><Covenants impact={impact} /></Tabs.Content>
    </Tabs.Root>
  );
}
