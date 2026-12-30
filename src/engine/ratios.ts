import { dec, Decimal, round, rounded, safeDiv, type Numeric } from "./utils";

/** A verified, consolidated annual period. Use a single currency and scale. */
export interface FinancialStatementDTO {
  currentAssets: Numeric;
  currentLiabilities: Numeric;
  inventory: Numeric;
  totalDebt: Numeric;
  totalEquity: Numeric;
  totalAssets: Numeric;
  revenue: Numeric;
  costOfGoodsSold: Numeric;
  ebitda: Numeric;
  netIncome: Numeric;
  interestExpense: Numeric;
  operatingCashFlow: Numeric | null;
  capex: Numeric;
  previousNetMarginPct?: Numeric | null;
}

/** Remaining installments are explicit as of the snapshot date, independent of wall time. */
export interface LoanDTO {
  id: string;
  lenderName: string;
  principalOutstanding: Numeric;
  interestRatePct: Numeric;
  monthlyRepayment: Numeric;
  remainingMonths: number;
}

export type IndicatorStatus = "healthy" | "watch" | "distressed";
export type DistressGrade = "A" | "B" | "C" | "D" | "F";

export interface HealthScorecard {
  indicators: Record<
    "liquidity" | "solvency" | "profitability" | "efficiency" | "debtServicing" | "cashFlow",
    IndicatorStatus
  >;
  distressGrade: DistressGrade;
  ratios: {
    currentRatio: number | null;
    quickRatio: number | null;
    workingCapital: number;
    debtToEquity: number | null;
    debtToAssets: number | null;
    grossMarginPct: number | null;
    operatingMarginPct: number | null;
    netMarginPct: number | null;
    assetTurnover: number | null;
    roaPct: number | null;
    roePct: number | null;
    interestCoverage: number | null;
    dscr: number | null;
    operatingCashFlow: number | null;
    freeCashFlow: number | null;
    monthlyCashBurn: number | null;
  };
  previousNetMarginPct: number | null;
  marginDeclined: boolean;
  dscrBasis: "operatingCashFlow" | "ebitdaMinusCapex";
}

// Phase 2 uses annual OCF whenever reported, including a verified zero.
export function debtServiceCash(s: FinancialStatementDTO): Decimal {
  return s.operatingCashFlow === null
    ? dec(s.ebitda).minus(s.capex)
    : dec(s.operatingCashFlow);
}

// Both floors are inclusive. Missing ratios trigger review, never a healthy default.
function band(value: Decimal | null, healthy: string, watch: string): IndicatorStatus {
  if (value === null) return "watch";
  if (value.gte(healthy)) return "healthy";
  return value.gte(watch) ? "watch" : "distressed";
}

function leverage(value: Decimal | null): IndicatorStatus {
  if (value === null || value.gt("2.5")) return "distressed";
  return value.lte("1.5") ? "healthy" : "watch";
}

function servicing(
  dscr: Decimal | null, coverage: Decimal | null, debt: Decimal,
): IndicatorStatus {
  if (debt.isZero() && dscr === null && coverage === null) return "healthy";
  const grades = [band(dscr, "1.5", "1.25"), band(coverage, "3", "1.5")];
  if (grades.includes("distressed")) return "distressed";
  return grades.includes("watch") ? "watch" : "healthy";
}

function cashFlow(ocf: Decimal | null, fcf: Decimal | null): IndicatorStatus {
  if (ocf === null || fcf === null) return "watch";
  if (ocf.lt(0)) return "distressed";
  return fcf.lt(0) || ocf.isZero() ? "watch" : "healthy";
}

function grade(indicators: HealthScorecard["indicators"]): DistressGrade {
  const penalty = { healthy: 0, watch: 1, distressed: 2 };
  const points = Object.values(indicators).reduce((sum, key) => sum.plus(penalty[key]), dec(0));
  if (points.isZero()) return "A";
  if (points.lte(2)) return "B";
  if (points.lte(5)) return "C";
  if (points.lte(8)) return "D";
  return "F";
}

export function calculateRatios(
  s: FinancialStatementDTO, loans: readonly LoanDTO[], projectedDscr?: Decimal | null,
): HealthScorecard {
  const assets = dec(s.totalAssets);
  const current = dec(s.currentAssets);
  const debt = dec(s.totalDebt);
  const equity = dec(s.totalEquity);
  const revenue = dec(s.revenue);
  const profit = dec(s.netIncome);
  const ebitda = dec(s.ebitda);
  const annualService = loans.reduce((sum, loan) => sum.plus(loan.monthlyRepayment), dec(0)).mul(12);
  const currentRatio = safeDiv(current, s.currentLiabilities);
  const debtToEquity = equity.gt(0) ? safeDiv(debt, equity) : null;
  const netMargin = safeDiv(profit.mul(100), revenue);
  const previous = s.previousNetMarginPct == null ? null : dec(s.previousNetMarginPct);
  const turnover = safeDiv(revenue, assets);
  const coverage = safeDiv(ebitda, s.interestExpense);
  // Debt simulations retain the exact annuity fraction until the display boundary.
  const dscr = projectedDscr === undefined ? safeDiv(debtServiceCash(s), annualService) : projectedDscr;
  const ocf = s.operatingCashFlow === null ? null : dec(s.operatingCashFlow);
  const fcf = ocf === null ? null : ocf.minus(s.capex);
  const burn = fcf === null ? null : Decimal.max(0, fcf.negated()).div(12);

  // Grade and compare before rounding. Red flags use these same classifications.
  const indicators = {
    liquidity: band(currentRatio, "1.5", "1"),
    solvency: leverage(debtToEquity),
    profitability: band(netMargin, "5", "0"),
    efficiency: band(turnover, "1", "0.5"),
    debtServicing: servicing(dscr, coverage, debt),
    cashFlow: cashFlow(ocf, fcf),
  };
  return {
    indicators,
    distressGrade: grade(indicators),
    ratios: {
      currentRatio: rounded(currentRatio),
      quickRatio: rounded(safeDiv(current.minus(s.inventory), s.currentLiabilities)),
      workingCapital: round(current.minus(s.currentLiabilities)),
      debtToEquity: rounded(debtToEquity),
      debtToAssets: rounded(safeDiv(debt, assets)),
      grossMarginPct: rounded(safeDiv(revenue.minus(s.costOfGoodsSold).mul(100), revenue)),
      operatingMarginPct: rounded(safeDiv(ebitda.mul(100), revenue)),
      netMarginPct: rounded(netMargin),
      assetTurnover: rounded(turnover),
      roaPct: rounded(safeDiv(profit.mul(100), assets)),
      roePct: equity.gt(0) ? rounded(safeDiv(profit.mul(100), equity)) : null,
      interestCoverage: rounded(coverage),
      dscr: rounded(dscr),
      operatingCashFlow: rounded(ocf, 2),
      freeCashFlow: rounded(fcf, 2),
      monthlyCashBurn: rounded(burn, 2),
    },
    previousNetMarginPct: rounded(previous),
    marginDeclined: previous !== null && netMargin !== null && netMargin.lt(previous),
    dscrBasis: ocf === null ? "ebitdaMinusCapex" : "operatingCashFlow",
  };
}
