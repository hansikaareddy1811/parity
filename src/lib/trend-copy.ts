import { trendMetrics, type TrendAnalysis, type TrendChange, type TrendMetric, type TrendPattern, type TrendPatternId, type TrendYear } from "@/engine/trends";
import { money, multiple, num, pct } from "./format";

/** Shared wording for Radar and Co-Pilot, so both cite the same figures the same way. */
export const trendLabels: Record<TrendMetric, string> = {
  revenue: "Revenue", netIncome: "Net profit", netMarginPct: "Net margin", totalDebt: "Total debt",
  interestExpense: "Interest expense", operatingCashFlow: "Operating cash flow", freeCashFlow: "Free cash flow",
  currentRatio: "Current ratio", debtToEquity: "Debt to equity", dscr: "DSCR",
  ebitda: "EBITDA", operatingMarginPct: "Operating margin", workingCapital: "Working capital",
};

/** The ten figures in the comparison table, in reading order. */
export const tableMetrics: readonly TrendMetric[] = [
  "revenue", "netIncome", "netMarginPct", "totalDebt", "interestExpense",
  "operatingCashFlow", "freeCashFlow", "currentRatio", "debtToEquity", "dscr",
];

const patternTitles: Record<TrendPatternId, string> = {
  "growth-without-profit": "Revenue is growing while profitability falls",
  "debt-outpacing-revenue": "Debt is growing faster than revenue",
  "interest-outpacing-profit": "Interest is rising faster than operating profit",
  "cash-weakening": "Cash generation is weakening",
  "dscr-deteriorating": "Debt servicing capacity is deteriorating",
};

export function trendValue(metric: TrendMetric, value: number | null) {
  if (value === null) return "—";
  const { unit } = trendMetrics[metric];
  return unit === "amount" ? money(value) + " Cr" : unit === "percent" ? pct(value) : multiple(value);
}

const signed = (value: number, text: string) => (value > 0 ? "+" : "") + text;

export function trendDelta(metric: TrendMetric, change: TrendChange) {
  const { unit } = trendMetrics[metric];
  const text = unit === "amount" ? money(change.delta) + " Cr" : unit === "percent" ? num(change.delta) + " pp" : multiple(change.delta);
  return signed(change.delta, text);
}

export function trendPct(change: TrendChange) {
  return change.pct === null ? null : signed(change.pct, pct(change.pct));
}

/** "Total debt rose from ₹1,034.00 Cr to ₹1,300.00 Cr (+25.73%)" */
export function describeChange(metric: TrendMetric, change: TrendChange) {
  const verb = change.direction === "up" ? "rose" : change.direction === "down" ? "fell" : "held";
  const label = trendLabels[metric];
  if (change.direction === "flat") return label + " held at " + trendValue(metric, change.to);
  const extra = trendMetrics[metric].unit === "amount" ? trendPct(change) ?? trendDelta(metric, change) : trendDelta(metric, change);
  return label + " " + verb + " from " + trendValue(metric, change.from) + " to " + trendValue(metric, change.to) + " (" + extra + ")";
}

export function patternTitle({ id }: Pick<TrendPattern, "id">) { return patternTitles[id]; }

export function patternEvidence(pattern: TrendPattern, latest: TrendYear) {
  const facts = pattern.metrics.flatMap(metric => {
    const change = latest.changes![metric];
    return change ? [describeChange(metric, change)] : [];
  });
  if (pattern.id === "dscr-deteriorating") facts.push(latest.changes!.dscr!.to < 1
    ? "Cash no longer covers a full year of repayments" : "The healthy floor is 1.50×");
  return facts.join(". ") + ".";
}

/** Notes that qualify the comparison. An empty list means every year is directly comparable. */
export function trendNotes({ years, excluded, omitted }: TrendAnalysis) {
  const notes: string[] = [];
  const earlier = years.filter(year => year.repaymentBasis === "current" && year.values.dscr !== null);
  if (earlier.length) notes.push("DSCR and the grade for " + earlier.map(year => year.label).join(", ")
    + " test that year's cash against the repayments in the current loan ledger.");
  if (years.some(year => year.usesLedgerDebt)) notes.push(
    "Debt and debt to equity use reported balance sheet figures in every year. The latest grade uses the loan ledger total chosen in 00 DATA.");
  years.forEach((year, i) => {
    if (i && !year.changes) notes.push("No adjacent close is on file between " + years[i - 1]!.label + " and " + year.label
      + ", so year-over-year change is not shown for " + year.label + ".");
  });
  if (excluded.length) notes.push(excluded.join(", ") + " does not cover a full year and is left out.");
  if (omitted.length) notes.push("Showing the latest " + years.length + " years. " + omitted.join(", ") + " remains on file.");
  return notes;
}
