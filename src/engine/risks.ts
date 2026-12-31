import type { ProjectEvaluation } from "./capital";
import type { CovenantDTO, simulateDebt } from "./debt";
import type { LedgerLoanDTO, PartialScorecard, PartialStatementDTO } from "./partial";
import { exitCandidate, profitDrivers, rankLoanPressure, weakProjects } from "./priorities";
import type { SurvivalWeek } from "./survival";
import type { TrendAnalysis } from "./trends";
import { dec, moneyAmount, rounded, safeDiv, type Decimal, type MoneyDTO, type Numeric } from "./utils";

type Covenant = ReturnType<typeof simulateDebt>["covenants"][number];

export interface RiskInput {
  scorecard: PartialScorecard;
  statement: PartialStatementDTO;
  loans: readonly LedgerLoanDTO[];
  /** Covenants that could be tested. */
  covenants: readonly Covenant[];
  /** Weekly cash before any turnaround step. Null without a current forecast. */
  weeks: readonly SurvivalWeek[] | null;
  /** Projects that stay in the portfolio. */
  projects: readonly ProjectEvaluation[];
  waccPct: number;
  trends: TrendAnalysis;
}

/** Each risk carries the verified figures behind it and the cause that explains them. */
export type RiskDetail =
  | { id: "cash-shortfall"; week: number; lowest: number; receipts: MoneyDTO; operating: MoneyDTO; debtService: MoneyDTO; cause: "operations" | "debt_service" }
  | { id: "covenant-breach"; breached: number; assessed: number; loanName: string; metric: CovenantDTO["metric"]; operator: CovenantDTO["operator"]; value: number | null; threshold: number; cause: CovenantDTO["metric"] }
  | { id: "debt-service"; dscr: number | null; interestCoverage: number | null; annualService: MoneyDTO; lenderName: string | null; sharePct: number | null; cause: "repayments" | "interest" }
  | { id: "maturity"; lenders: string[]; principal: MoneyDTO; months: number; cause: "refinancing" }
  | { id: "cash-flow"; freeCashFlow: number; operatingCashFlow: number; capex: Numeric; cause: "operations" | "capex" }
  | { id: "liquidity"; currentRatio: number | null; workingCapital: number | null; inventorySharePct: number | null; cause: "inventory" | "current_liabilities" }
  | { id: "leverage"; debtToEquity: number | null; equity: Numeric; debtGrowthPct: number | null; revenueGrowthPct: number | null; cause: "equity" | "debt_growth" | "debt_level" }
  | { id: "losses"; netMarginPct: number; operatingCostPct: number | null; interestToEbitdaPct: number | null; cause: "interest" | "operating_costs" }
  | { id: "weak-projects"; count: number; npv: MoneyDTO; worst: string; worstNpv: number; annualNetCashFlow: number; exitValue: MoneyDTO; cause: "negative_cash" | "low_return" };
export type Risk = RiskDetail & { severity: "critical" | "warning"; targetModule: "survival" | "capital" | "debt" };

const HALF = 50;
const YEAR = 12;
const QUARTER = 3;

/** The five most pressing risks. Critical ones come first, then those that can stop payments soonest. */
export function rankRisks(input: RiskInput, limit = 5): Risk[] {
  const { scorecard, statement: s, loans, covenants, weeks, projects, waccPct, trends } = input;
  const { ratios: r, indicators } = scorecard;
  const risks: Risk[] = [];
  const add = (severity: Risk["severity"], targetModule: Risk["targetModule"], detail: RiskDetail) => risks.push({ ...detail, severity, targetModule });
  const level = (pillar: keyof typeof indicators) => indicators[pillar] === "distressed" ? "critical" as const : "warning" as const;
  const concerning = (pillar: keyof typeof indicators) => indicators[pillar] === "distressed" || indicators[pillar] === "watch";

  const shortfall = weeks?.find(row => row.endingCash < 0);
  if (weeks && shortfall) {
    const total = (field: "inflow" | "outflow" | "debtService") => weeks.reduce((sum, row) => sum.plus(row[field]), dec(0));
    const receipts = total("inflow");
    const operating = total("outflow");
    add("critical", "survival", {
      id: "cash-shortfall", week: shortfall.week, lowest: Math.min(...weeks.map(row => row.endingCash)),
      receipts: moneyAmount(receipts), operating: moneyAmount(operating), debtService: moneyAmount(total("debtService")),
      cause: operating.gt(receipts) ? "operations" : "debt_service",
    });
  }

  const breaches = covenants.filter(row => row.beforeStatus === "breach");
  const [breach] = breaches;
  if (breach) {
    add("critical", "debt", {
      id: "covenant-breach", breached: breaches.length, assessed: covenants.length, loanName: breach.loanName, metric: breach.metric,
      operator: breach.operator, value: breach.beforeValue, threshold: breach.threshold, cause: breach.metric,
    });
  }

  const [lender] = rankLoanPressure(loans);
  if (concerning("debtServicing")) {
    // Interest is the cause when operating profit barely covers it, whatever the principal schedule.
    const interest = r.interestCoverage !== null && dec(r.interestCoverage).lt("1.5");
    add(level("debtServicing"), "debt", {
      id: "debt-service", dscr: r.dscr, interestCoverage: r.interestCoverage,
      annualService: moneyAmount(loans.reduce((sum, loan) => sum.plus(loan.monthlyRepayment), dec(0)).mul(YEAR)),
      lenderName: lender?.lenderName ?? null, sharePct: lender?.sharePct ?? null, cause: interest ? "interest" : "repayments",
    });
  }

  const maturing = loans.filter(loan => loan.remainingMonths !== null && loan.remainingMonths <= YEAR && dec(loan.principalOutstanding).gt(0));
  if (maturing.length) {
    const months = Math.min(...maturing.map(loan => loan.remainingMonths!));
    add(months <= QUARTER ? "critical" : "warning", "debt", {
      id: "maturity", lenders: maturing.map(loan => loan.lenderName), months, cause: "refinancing",
      principal: moneyAmount(maturing.reduce((sum, loan) => sum.plus(loan.principalOutstanding), dec(0))),
    });
  }

  if (r.freeCashFlow !== null && r.freeCashFlow < 0) {
    const operating = r.operatingCashFlow!;
    add(level("cashFlow"), "survival", {
      id: "cash-flow", freeCashFlow: r.freeCashFlow, operatingCashFlow: operating, capex: s.capex!, cause: operating < 0 ? "operations" : "capex",
    });
  }

  if (concerning("liquidity")) {
    const share = rounded(safeDiv(dec(s.inventory!).mul(100), s.currentAssets!));
    add(level("liquidity"), "survival", {
      id: "liquidity", currentRatio: r.currentRatio, workingCapital: r.workingCapital, inventorySharePct: share,
      cause: share !== null && share >= HALF ? "inventory" : "current_liabilities",
    });
  }

  if (concerning("solvency")) {
    const changes = trends.years.at(-1)?.changes;
    const debt = changes?.totalDebt?.pct ?? null;
    const revenue = changes?.revenue?.pct ?? null;
    const thin = dec(s.totalEquity!).lte(0);
    add(thin ? "critical" : "warning", "debt", {
      id: "leverage", debtToEquity: r.debtToEquity, equity: s.totalEquity!, debtGrowthPct: debt, revenueGrowthPct: revenue,
      cause: thin ? "equity" : debt !== null && revenue !== null && debt > revenue ? "debt_growth" : "debt_level",
    });
  }

  if (indicators.profitability === "distressed" && r.netMarginPct !== null) {
    const drivers = profitDrivers(s)!;
    add("warning", "capital", {
      id: "losses", netMarginPct: r.netMarginPct, operatingCostPct: drivers.operatingCostPct, interestToEbitdaPct: drivers.interestToEbitdaPct,
      // Operations earn a profit that interest then absorbs, or they do not earn one.
      cause: dec(s.ebitda!).gt(0) && dec(s.interestExpense!).mul(2).gte(s.ebitda!) ? "interest" : "operating_costs",
    });
  }

  const weak = weakProjects(projects, waccPct);
  const worst = exitCandidate(weak);
  if (worst) {
    add("warning", "capital", {
      id: "weak-projects", count: weak.length, worst: worst.name, worstNpv: worst.npv, annualNetCashFlow: worst.annualNetCashFlow, exitValue: worst.liquidationValue,
      npv: moneyAmount(weak.reduce((sum: Decimal, row) => sum.plus(row.project.npv), dec(0))),
      cause: worst.annualNetCashFlow < 0 ? "negative_cash" : "low_return",
    });
  }

  // Each group keeps the order above, which runs from the nearest payment to the longest view.
  return [...risks.filter(row => row.severity === "critical"), ...risks.filter(row => row.severity === "warning")].slice(0, limit);
}
