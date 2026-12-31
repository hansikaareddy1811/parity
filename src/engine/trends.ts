import { assessHealth, type LedgerLoanDTO, type PartialScorecard, type PartialStatementDTO } from "./partial";
import type { DistressGrade } from "./ratios";
import { dec, round, rounded, type Decimal, type Numeric } from "./utils";

/** One verified close. Amounts share the profile's currency and scale. */
export interface TrendPeriodInput {
  label: string;
  periodStart: string;
  periodEnd: string;
  /** As reported. Total debt stays on the balance sheet basis so every year compares like for like. */
  statement: PartialStatementDTO;
  /** Set when a reviewer chose the loan ledger total. It moves the grade only, exactly as in Radar. */
  governingDebt?: Numeric | null;
  /** Null when no loan ledger covers this close. */
  loans: readonly LedgerLoanDTO[] | null;
  /** An earlier close can only be tested against the repayments in the current ledger. */
  repaymentBasis: "period" | "current";
}

export const trendMetrics = {
  revenue: { unit: "amount", better: "up" },
  netIncome: { unit: "amount", better: "up" },
  netMarginPct: { unit: "percent", better: "up" },
  totalDebt: { unit: "amount", better: "down" },
  interestExpense: { unit: "amount", better: "down" },
  operatingCashFlow: { unit: "amount", better: "up" },
  freeCashFlow: { unit: "amount", better: "up" },
  currentRatio: { unit: "multiple", better: "up" },
  debtToEquity: { unit: "multiple", better: "down" },
  dscr: { unit: "multiple", better: "up" },
  ebitda: { unit: "amount", better: "up" },
  operatingMarginPct: { unit: "percent", better: "up" },
  workingCapital: { unit: "amount", better: "up" },
} as const;
export type TrendMetric = keyof typeof trendMetrics;
const metricKeys = Object.keys(trendMetrics) as TrendMetric[];

export interface TrendChange {
  from: number;
  to: number;
  delta: number;
  /** Null when the earlier figure is zero or negative, where a percentage has no meaning. */
  pct: number | null;
  direction: "up" | "down" | "flat";
  favourable: boolean | null;
}
type Changes = Record<TrendMetric, TrendChange | null>;

export type TrendPatternId =
  | "growth-without-profit" | "debt-outpacing-revenue" | "interest-outpacing-profit"
  | "cash-weakening" | "dscr-deteriorating";
export interface TrendPattern {
  id: TrendPatternId;
  severity: "critical" | "warning";
  metrics: readonly TrendMetric[];
  targetModule: "survival" | "capital" | "debt";
  /** Consecutive year-over-year intervals with this pattern, ending at the latest close. */
  intervals: number;
  since: string;
}

export interface TrendYear {
  label: string;
  periodEnd: string;
  values: Record<TrendMetric, number | null>;
  /** Null for the first year and after a gap, where no adjacent year is on file. */
  changes: Changes | null;
  indicators: PartialScorecard["indicators"];
  distressGrade: DistressGrade | null;
  /** First year with positive revenue and debt = 100. */
  index: { revenue: number | null; totalDebt: number | null };
  repaymentBasis: TrendPeriodInput["repaymentBasis"];
  usesLedgerDebt: boolean;
}

export interface TrendAnalysis {
  years: TrendYear[];
  /** Closes that do not cover about twelve months. */
  excluded: string[];
  /** Older closes beyond the five-year window. */
  omitted: string[];
  /** First to latest year on file. */
  span: Changes | null;
  patterns: TrendPattern[];
}

export const MAX_TREND_YEARS = 5;

function days(from: string, to: string) {
  return dec(Date.parse(to)).minus(Date.parse(from)).div(86_400_000);
}

// Fifty-two and fifty-three week years qualify. Quarters and half years never mix with annual figures.
function annual({ periodStart, periodEnd }: TrendPeriodInput) {
  const length = days(periodStart, periodEnd);
  return length.gte(350) && length.lte(380);
}

function adjacent(previous: TrendPeriodInput, next: TrendPeriodInput) {
  const gap = days(previous.periodEnd, next.periodStart);
  return gap.gte(0) && gap.lte(7);
}

type Exact = Record<TrendMetric, Decimal | null>;

function measure(period: TrendPeriodInput) {
  const { statement: s, loans, governingDebt } = period;
  const reported = assessHealth(s, loans);
  const usesLedgerDebt = governingDebt != null && s.totalDebt !== null && !dec(governingDebt).eq(s.totalDebt);
  const graded = usesLedgerDebt ? assessHealth({ ...s, totalDebt: governingDebt }, loans) : reported;
  const { ratios } = reported;
  const exact = (value: Numeric | null) => value === null ? null : dec(value);
  const values: Exact = {
    revenue: exact(s.revenue), netIncome: exact(s.netIncome), netMarginPct: exact(ratios.netMarginPct),
    totalDebt: exact(s.totalDebt), interestExpense: exact(s.interestExpense),
    operatingCashFlow: exact(ratios.operatingCashFlow), freeCashFlow: exact(ratios.freeCashFlow),
    currentRatio: exact(ratios.currentRatio), debtToEquity: exact(ratios.debtToEquity), dscr: exact(ratios.dscr),
    ebitda: exact(s.ebitda), operatingMarginPct: exact(ratios.operatingMarginPct), workingCapital: exact(ratios.workingCapital),
  };
  return { period, values, graded, usesLedgerDebt };
}

function changeOf(metric: TrendMetric, from: Decimal | null, to: Decimal | null): TrendChange | null {
  if (from === null || to === null) return null;
  const { better } = trendMetrics[metric];
  const delta = to.minus(from);
  // Direction follows the two decimals on screen, so a movement never cites two identical figures.
  const sign = to.toDecimalPlaces(2).cmp(from.toDecimalPlaces(2));
  const direction = sign > 0 ? "up" : sign < 0 ? "down" : "flat";
  return {
    from: round(from, 4), to: round(to, 4), delta: round(delta, 4),
    pct: from.gt(0) ? rounded(delta.mul(100).div(from)) : null,
    direction, favourable: direction === "flat" ? null : direction === better,
  };
}

function changesBetween(from: Exact, to: Exact): Changes {
  return Object.fromEntries(metricKeys.map(key => [key, changeOf(key, from[key], to[key])])) as Changes;
}

// True when a cost or obligation grows and the figure that supports it grows more slowly or shrinks.
// Growth from zero has no percentage but always outpaces an established base.
function outpaces(load: TrendChange | null, support: TrendChange | null) {
  if (load?.direction !== "up" || !support) return false;
  if (support.direction !== "up" || load.pct === null) return true;
  return support.pct !== null && dec(load.pct).toDecimalPlaces(2).gt(dec(support.pct).toDecimalPlaces(2));
}

type Detected = Omit<TrendPattern, "intervals" | "since">;

function detect(c: Changes): Detected[] {
  const found: Detected[] = [];
  const fell = (metric: TrendMetric) => c[metric]?.direction === "down";
  const severity = (critical: boolean) => critical ? "critical" as const : "warning" as const;
  if (c.revenue?.direction === "up" && (fell("netMarginPct") || fell("netIncome"))) {
    found.push({
      id: "growth-without-profit", severity: severity(c.netIncome!.to < 0),
      metrics: ["revenue", "netMarginPct", "netIncome"], targetModule: "capital",
    });
  }
  if (outpaces(c.totalDebt, c.revenue)) {
    found.push({ id: "debt-outpacing-revenue", severity: "warning", metrics: ["totalDebt", "revenue"], targetModule: "debt" });
  }
  if (outpaces(c.interestExpense, c.ebitda)) {
    found.push({ id: "interest-outpacing-profit", severity: "warning", metrics: ["interestExpense", "ebitda"], targetModule: "debt" });
  }
  if (fell("operatingCashFlow") || fell("freeCashFlow")) {
    found.push({
      id: "cash-weakening", severity: severity(c.operatingCashFlow!.to < 0),
      metrics: ["operatingCashFlow", "freeCashFlow"], targetModule: "survival",
    });
  }
  // Report a decline once DSCR is below the 1.50× healthy floor. Below 1.00×, cash no longer covers repayments.
  if (fell("dscr") && dec(c.dscr!.to).lt("1.5")) {
    found.push({ id: "dscr-deteriorating", severity: severity(c.dscr!.to < 1), metrics: ["dscr"], targetModule: "debt" });
  }
  return found;
}

/** Compare verified annual closes. Order of the input does not matter and nothing is filled or interpolated. */
export function analyzeTrends(periods: readonly TrendPeriodInput[]): TrendAnalysis {
  const ordered = periods.filter(annual).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const window = ordered.slice(-MAX_TREND_YEARS).map(measure);
  const base = window.find(({ values }) => values.revenue?.gt(0) && values.totalDebt?.gt(0));
  const indexed = (row: typeof window[number], metric: "revenue" | "totalDebt") => {
    const value = row.values[metric];
    if (!base || value === null || window.indexOf(row) < window.indexOf(base)) return null;
    return round(value.mul(100).div(base.values[metric]!), 4);
  };

  const detected: Detected[][] = [];
  const years = window.map((row, i): TrendYear => {
    const previous = window[i - 1];
    const changes = previous && adjacent(previous.period, row.period) ? changesBetween(previous.values, row.values) : null;
    detected.push(changes ? detect(changes) : []);
    return {
      label: row.period.label, periodEnd: row.period.periodEnd, changes,
      values: Object.fromEntries(metricKeys.map(key => [key, rounded(row.values[key])])) as TrendYear["values"],
      indicators: row.graded.indicators, distressGrade: row.graded.distressGrade,
      index: { revenue: indexed(row, "revenue"), totalDebt: indexed(row, "totalDebt") },
      repaymentBasis: row.period.repaymentBasis, usesLedgerDebt: row.usesLedgerDebt,
    };
  });

  const last = window.length - 1;
  const patterns = (detected[last] ?? []).map((pattern): TrendPattern => {
    let intervals = 0;
    while (detected[last - intervals]!.some(item => item.id === pattern.id)) intervals++;
    return { ...pattern, intervals, since: years[last - intervals]!.label };
  });
  return {
    years, patterns,
    span: last > 0 ? changesBetween(window[0]!.values, window[last]!.values) : null,
    excluded: periods.filter(period => !annual(period)).map(period => period.label),
    omitted: ordered.slice(0, -MAX_TREND_YEARS).map(period => period.label),
  };
}
