import { describe, expect, it } from "vitest";
import { calculateRatios, type FinancialStatementDTO } from "../ratios";
import { dec, round, safeDiv } from "../utils";
import { demoLoans, demoStatement, healthyLoans, healthyStatement } from "./fixtures";

function score(overrides: Partial<FinancialStatementDTO>) {
  return calculateRatios({ ...healthyStatement, ...overrides }, healthyLoans);
}

describe("decimal boundaries", () => {
  it("preserves precision until display, including a custom division fallback", () => {
    expect(safeDiv("0.30", "0.1")?.eq(3)).toBe(true);
    expect(safeDiv(0, 0)).toBeNull();
    expect(safeDiv(20, "-0.00", "2.35")?.toString()).toBe("2.35");
    expect(round(dec("1.005"))).toBe(1.01);
    expect(round(dec("-0.001"))).toBe(0);
  });

  it("rejects non-finite data and numeric overflow at the DTO boundary", () => {
    expect(() => dec("NaN")).toThrow("finite");
    expect(() => safeDiv(1, Infinity)).toThrow("finite");
    expect(() => round(dec("1e400"))).toThrow("DTO number range");
  });
});

describe("health scorecard", () => {
  it("reports all ratios and six healthy indicators for the reference company", () => {
    const result = score({});
    expect(result.distressGrade).toBe("A");
    expect(Object.values(result.indicators)).toEqual(Array(6).fill("healthy"));
    expect(result.ratios).toEqual({
      currentRatio: 2, quickRatio: 1.5, workingCapital: 180,
      debtToEquity: 0.4, debtToAssets: 0.24, grossMarginPct: 40,
      operatingMarginPct: 20, netMarginPct: 8, assetTurnover: 1.5,
      roaPct: 12, roePct: 20, interestCoverage: 12.5, dscr: 1.5,
      operatingCashFlow: 180, freeCashFlow: 120, monthlyCashBurn: 0,
    });
  });

  it("grades the consolidated Gensol FY25 inputs using EBITDA and annualized loan payments", () => {
    const result = calculateRatios(demoStatement, demoLoans);
    expect(result.distressGrade).toBe("F");
    expect(result.indicators).toEqual({
      liquidity: "distressed", solvency: "distressed", profitability: "watch",
      efficiency: "watch", debtServicing: "distressed", cashFlow: "watch",
    });
    expect(result.ratios).toEqual({
      currentRatio: 0.88, quickRatio: 0.6092, workingCapital: -72,
      debtToEquity: 3.25, debtToAssets: 0.5909, grossMarginPct: 37.5,
      operatingMarginPct: 19.1781, netMarginPct: 1.2329, assetTurnover: 0.6636,
      roaPct: 0.8182, roePct: 4.5, interestCoverage: 1.75, dscr: 0.6556,
      operatingCashFlow: 225, freeCashFlow: -115, monthlyCashBurn: 9.58,
    });
  });

  it.each([0, "-0.01"])("treats equity of %s as distressed, with undefined D/E and ROE", (totalEquity) => {
    const result = score({ totalEquity });
    expect(result.ratios.debtToEquity).toBeNull();
    expect(result.ratios.roePct).toBeNull();
    expect(result.indicators.solvency).toBe("distressed");
  });

  it("keeps zero denominators unavailable without turning them into a decline", () => {
    const result = score({
      revenue: 0, currentLiabilities: 0, totalAssets: 0,
      previousNetMarginPct: 8, interestExpense: 0,
    });
    expect(result.ratios).toMatchObject({
      grossMarginPct: null, operatingMarginPct: null, netMarginPct: null,
      currentRatio: null, quickRatio: null, interestCoverage: null,
      assetTurnover: null, debtToAssets: null, roaPct: null,
    });
    expect(result.marginDeclined).toBe(false);
    expect(result.indicators.debtServicing).toBe("watch");
  });

  it("distinguishes a debt-free company from an incomplete debt schedule", () => {
    const result = calculateRatios({ ...healthyStatement, totalDebt: 0, interestExpense: 0 }, []);
    expect(result.ratios.dscr).toBeNull();
    expect(result.indicators.debtServicing).toBe("healthy");
    expect(calculateRatios(healthyStatement, []).indicators.debtServicing).toBe("watch");
  });

  it("uses the explicit EBITDA less capex fallback only when OCF is absent", () => {
    const result = score({ operatingCashFlow: null });
    expect(result.dscrBasis).toBe("ebitdaMinusCapex");
    expect(result.ratios).toMatchObject({
      dscr: 2, operatingCashFlow: null, freeCashFlow: null, monthlyCashBurn: null,
    });
    expect(result.indicators.cashFlow).toBe("watch");
    const zero = score({ operatingCashFlow: 0, capex: 0 });
    expect(zero.dscrBasis).toBe("operatingCashFlow");
    expect(zero.ratios.dscr).toBe(0);
    expect(zero.indicators.cashFlow).toBe("watch");
  });

  it("keeps the stated boundaries inclusive and scores intermediate grades", () => {
    expect(score({ totalDebt: 900, currentAssets: 270, netIncome: 75 }).distressGrade).toBe("A");
    expect(score({ totalDebt: 1500, currentAssets: 180 }).distressGrade).toBe("B");
    expect(score({ totalDebt: 1500, currentAssets: 180, netIncome: 0 }).distressGrade).toBe("C");
    expect(score({ totalDebt: 1501, currentAssets: 179, netIncome: -1 }).distressGrade).toBe("D");
    expect(score({ operatingCashFlow: 150, interestExpense: 200 }).indicators.debtServicing).toBe("watch");
    expect(score({ revenue: 0 }).indicators.efficiency).toBe("distressed");
  });
});
