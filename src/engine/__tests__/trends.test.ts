import { describe, expect, it } from "vitest";
import { analyzeTrends, trendMetrics, type TrendMetric, type TrendPeriodInput } from "../trends";
import { healthyLoans, healthyStatement } from "./fixtures";

type Change = Partial<TrendPeriodInput["statement"]>;
function year(fy: number, statement: Change = {}, rest: Partial<TrendPeriodInput> = {}): TrendPeriodInput {
  return {
    label: "FY" + fy, periodStart: `20${fy - 1}-04-01`, periodEnd: `20${fy}-03-31`, statement: { ...healthyStatement, ...statement },
    loans: healthyLoans, repaymentBasis: "period", ...rest,
  };
}
const ids = (periods: TrendPeriodInput[]) => analyzeTrends(periods).patterns.map(row => row.id);

describe("year-over-year change", () => {
  it("returns exact deltas, percentages and direction for every required metric", () => {
    const before = year(24, {
      revenue: "1000", netIncome: "50", totalDebt: "400", totalEquity: "200", interestExpense: "40", operatingCashFlow: "180", capex: "100",
      currentAssets: "300", currentLiabilities: "200", ebitda: "200",
    });
    const after = year(25, {
      revenue: "1100", netIncome: "44", totalDebt: "500", totalEquity: "200", interestExpense: "50", operatingCashFlow: "150", capex: "120",
      currentAssets: "300", currentLiabilities: "250", ebitda: "210",
    });
    const { years, span } = analyzeTrends([before, after]);
    const changes = years[1]!.changes!;
    const read = (key: TrendMetric) => [changes[key]!.delta, changes[key]!.pct, changes[key]!.direction, changes[key]!.favourable];
    expect(read("revenue")).toEqual([100, 10, "up", true]);
    expect(read("netIncome")).toEqual([-6, -12, "down", false]);
    expect(read("netMarginPct")).toEqual([-1, -20, "down", false]);
    expect(read("totalDebt")).toEqual([100, 25, "up", false]);
    expect(read("interestExpense")).toEqual([10, 25, "up", false]);
    expect(read("operatingCashFlow")).toEqual([-30, -16.6667, "down", false]);
    expect(read("freeCashFlow")).toEqual([-50, -62.5, "down", false]);
    expect(read("currentRatio")).toEqual([-0.3, -20, "down", false]);
    expect(read("debtToEquity")).toEqual([0.5, 25, "up", false]);
    expect(read("dscr")).toEqual([-0.25, -16.6667, "down", false]);
    expect(span).toEqual(changes);
    expect(years[0]!.changes).toBeNull();
    expect(Object.keys(years[1]!.values)).toEqual(Object.keys(trendMetrics));
  });

  it("gives no percentage from a zero or negative base", () => {
    for (const base of ["0", "-20"]) {
      const change = analyzeTrends([year(24, { netIncome: base }), year(25, { netIncome: "10" })]).years[1]!.changes!.netIncome!;
      expect(change).toMatchObject({ pct: null, direction: "up", favourable: true, delta: 10 - Number(base) });
    }
  });

  it("treats a movement below two decimals as flat", () => {
    const change = analyzeTrends([year(24, { revenue: "100.001" }), year(25, { revenue: "100.004" })]).years[1]!.changes!.revenue!;
    expect(change).toMatchObject({ direction: "flat", favourable: null });
  });

  it("leaves a missing figure empty rather than filling it from another year", () => {
    const { years } = analyzeTrends([year(24, { revenue: null, netIncome: null }), year(25)]);
    expect(years[0]!.values.revenue).toBeNull();
    expect(years[1]!.changes!.revenue).toBeNull();
    expect(years[1]!.changes!.totalDebt).not.toBeNull();
    expect(years[0]!.distressGrade).toBeNull();
  });
});

describe("comparable periods", () => {
  it("orders closes, keeps the latest five and leaves out part years", () => {
    const part = { ...year(26), label: "H1 FY26", periodStart: "2025-04-01", periodEnd: "2025-09-30" };
    const result = analyzeTrends([part, year(25), year(20), year(22), year(24), year(23), year(21)]);
    expect(result.years.map(row => row.label)).toEqual(["FY21", "FY22", "FY23", "FY24", "FY25"]);
    expect(result).toMatchObject({ excluded: ["H1 FY26"], omitted: ["FY20"] });
  });

  it("does not present a two-year gap as a year-over-year change", () => {
    const { years, span, patterns } = analyzeTrends([year(22, { totalDebt: "10" }), year(25)]);
    expect(years[1]!.changes).toBeNull();
    expect(span!.totalDebt!.direction).toBe("up");
    expect(patterns).toEqual([]);
  });

  it("handles no period and one period", () => {
    expect(analyzeTrends([])).toEqual({ years: [], excluded: [], omitted: [], span: null, patterns: [] });
    expect(analyzeTrends([year(25)])).toMatchObject({ span: null, patterns: [] });
  });

  it("indexes debt and revenue from the first year where both are positive", () => {
    const { years } = analyzeTrends([year(23, { totalDebt: "0" }), year(24, { revenue: "200", totalDebt: "50" }), year(25, { revenue: null, totalDebt: "75" })]);
    expect(years.map(row => row.index)).toEqual([
      { revenue: null, totalDebt: null }, { revenue: 100, totalDebt: 100 }, { revenue: null, totalDebt: 150 },
    ]);
    expect(analyzeTrends([year(25, { totalDebt: "0" })]).years[0]!.index).toEqual({ revenue: null, totalDebt: null });
  });

  it("compares reported debt but grades on the ledger total a reviewer chose", () => {
    const reported = analyzeTrends([year(25)]).years[0]!;
    const governed = analyzeTrends([year(25, {}, { governingDebt: "5000" })]).years[0]!;
    expect(governed.values).toEqual(reported.values);
    expect(governed).toMatchObject({ usesLedgerDebt: true, indicators: { solvency: "distressed" } });
    expect(analyzeTrends([year(25, {}, { governingDebt: healthyStatement.totalDebt })]).years[0]!.usesLedgerDebt).toBe(false);
  });
});

describe("emerging risk patterns", () => {
  const steady = { revenue: "1000", ebitda: "200", netIncome: "100", interestExpense: "20", totalDebt: "200", operatingCashFlow: "300", capex: "50" };

  it("finds nothing when performance is unchanged or improving", () => {
    expect(ids([year(24, steady), year(25, steady)])).toEqual([]);
    expect(ids([year(24, steady), year(25, { ...steady, revenue: "1100", netIncome: "120", ebitda: "230", operatingCashFlow: "330", totalDebt: "190" })])).toEqual([]);
  });

  it.each([
    ["revenue rises while margin falls", { revenue: "1200", netIncome: "110", ebitda: "240" }, "growth-without-profit", "warning"],
    ["revenue rises into a net loss", { revenue: "1200", netIncome: "-5", ebitda: "240" }, "growth-without-profit", "critical"],
    ["debt grows faster than revenue", { revenue: "1050", netIncome: "110", ebitda: "210", totalDebt: "260" }, "debt-outpacing-revenue", "warning"],
    ["debt grows while revenue is flat", { totalDebt: "210" }, "debt-outpacing-revenue", "warning"],
    ["interest grows faster than EBITDA", { ebitda: "210", interestExpense: "30" }, "interest-outpacing-profit", "warning"],
    ["operating cash falls", { operatingCashFlow: "290" }, "cash-weakening", "warning"],
    ["free cash falls on higher capital spending", { capex: "90" }, "cash-weakening", "warning"],
    ["operating cash turns negative", { operatingCashFlow: "-1", capex: "0" }, "cash-weakening", "critical"],
    ["DSCR falls below the healthy floor", { operatingCashFlow: "150", capex: "0" }, "dscr-deteriorating", "warning"],
    ["DSCR falls below one", { operatingCashFlow: "100", capex: "0" }, "dscr-deteriorating", "critical"],
  ] as const)("detects when %s", (_, change, id, severity) => {
    const base = id === "dscr-deteriorating" ? { ...steady, operatingCashFlow: "170" } : steady;
    const { patterns } = analyzeTrends([year(24, base), year(25, { ...base, ...change })]);
    expect(patterns).toContainEqual(expect.objectContaining({ id, severity, intervals: 1, since: "FY24" }));
  });

  it("does not report a DSCR decline that stays in the healthy range", () => {
    expect(ids([year(24, { ...steady, operatingCashFlow: "400" }), year(25, steady)])).toEqual(["cash-weakening"]);
  });

  it("treats new debt as outpacing revenue and needs both sides of a comparison", () => {
    expect(ids([year(24, { ...steady, totalDebt: "0" }), year(25, { ...steady, revenue: "2000", netIncome: "200" })])).toEqual(["debt-outpacing-revenue"]);
    expect(ids([year(24, { ...steady, revenue: null }), year(25, { ...steady, totalDebt: "400" })])).toEqual([]);
    // Growth from a loss has no percentage to rank against.
    expect(ids([year(24, { ...steady, ebitda: "-10" }), year(25, { ...steady, interestExpense: "30" })])).toEqual([]);
  });

  it("counts consecutive years from the latest close", () => {
    const debt = (fy: number, totalDebt: string) => year(fy, { ...steady, totalDebt });
    const [pattern] = analyzeTrends([debt(22, "300"), debt(23, "200"), debt(24, "210"), debt(25, "220")]).patterns;
    expect(pattern).toMatchObject({ id: "debt-outpacing-revenue", intervals: 2, since: "FY23", targetModule: "debt" });
  });
});
