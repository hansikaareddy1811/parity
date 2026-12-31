import type { ProjectEvaluation } from "./capital";
import type { LedgerLoanDTO, PartialStatementDTO } from "./partial";
import { dec, moneyAmount, rounded, safeDiv, type MoneyDTO } from "./utils";

export interface LoanPressure {
  loanId: string;
  lenderName: string;
  annualRepayment: MoneyDTO;
  /** Share of every scheduled repayment in the ledger. Null when none is due. */
  sharePct: number | null;
}

/** Rank open facilities by scheduled repayment, the cash each one claims. A higher rate breaks a tie. */
export function rankLoanPressure(loans: readonly LedgerLoanDTO[]): LoanPressure[] {
  const total = loans.reduce((sum, loan) => sum.plus(loan.monthlyRepayment), dec(0));
  return loans.filter(loan => dec(loan.principalOutstanding).gt(0))
    .sort((a, b) => dec(b.monthlyRepayment).cmp(a.monthlyRepayment) || dec(b.interestRatePct).cmp(a.interestRatePct))
    .map(loan => ({
      loanId: loan.id, lenderName: loan.lenderName,
      annualRepayment: moneyAmount(dec(loan.monthlyRepayment).mul(12)),
      sharePct: rounded(safeDiv(dec(loan.monthlyRepayment).mul(100), total)),
    }));
}

export interface WeakProject {
  project: ProjectEvaluation;
  negativeNpv: boolean;
  belowWacc: boolean;
}

/** Projects that destroy value at the company WACC, worst NPV first. */
export function weakProjects(projects: readonly ProjectEvaluation[], waccPct: number): WeakProject[] {
  return projects.map(project => ({
    project, negativeNpv: project.npv < 0, belowWacc: project.irrPct !== null && project.irrPct < waccPct,
  })).filter(row => row.negativeNpv || row.belowWacc).sort((a, b) => dec(a.project.npv).cmp(b.project.npv));
}

/** The project to test for a sale. An engine Exit verdict comes before a lower NPV that the engine still wants reviewed. */
export function exitCandidate(weak: readonly WeakProject[]): ProjectEvaluation | null {
  return (weak.find(row => row.project.verdict === "exit") ?? weak[0])?.project ?? null;
}

/** Where revenue goes between the top line and net income. Null without a verified income statement. */
export function profitDrivers({ revenue, ebitda, interestExpense, netIncome }: PartialStatementDTO) {
  if (revenue === null || ebitda === null || interestExpense === null || netIncome === null) return null;
  const operatingCosts = dec(revenue).minus(ebitda);
  return {
    operatingCosts: moneyAmount(operatingCosts),
    operatingCostPct: rounded(safeDiv(operatingCosts.mul(100), revenue)),
    interestToEbitdaPct: dec(ebitda).gt(0) ? rounded(dec(interestExpense).mul(100).div(ebitda)) : null,
    /** Depreciation, tax and any other items between EBITDA less interest and net income. */
    otherCharges: moneyAmount(dec(ebitda).minus(interestExpense).minus(netIncome)),
  };
}

type Outcome = { totalDebt: MoneyDTO; monthlyDebtService: MoneyDTO; dscr: number | null; breachedCovenants: number };
export type Winner = "first" | "second" | "tie";

/** Compare two projected outcomes on the figures a lender reviews. */
export function compareOutcomes(first: Outcome, second: Outcome) {
  const lower = (a: MoneyDTO, b: MoneyDTO): Winner => {
    const order = dec(a).cmp(b);
    return order < 0 ? "first" : order > 0 ? "second" : "tie";
  };
  return {
    monthlyDebtService: lower(first.monthlyDebtService, second.monthlyDebtService),
    totalDebt: lower(first.totalDebt, second.totalDebt),
    breachedCovenants: lower(first.breachedCovenants, second.breachedCovenants),
    dscr: first.dscr === null || second.dscr === null ? null : lower(second.dscr, first.dscr),
  };
}
