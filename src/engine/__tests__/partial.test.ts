import { describe, expect, it } from "vitest";
import { simulateDebt, type CovenantDTO } from "../debt";
import {
  assessHealth, canRestructure, isMatured, profileCompleteness, simulateAvailableDebt, unassessedCovenants,
  type LedgerLoanDTO, type PartialStatementDTO,
} from "../partial";
import { calculateRatios, type FinancialStatementDTO } from "../ratios";

const none: PartialStatementDTO = {
  currentAssets: null, currentLiabilities: null, inventory: null, totalDebt: null, totalEquity: null, totalAssets: null,
  revenue: null, costOfGoodsSold: null, ebitda: null, netIncome: null, interestExpense: null,
  operatingCashFlow: null, capex: null,
};
const balance = {
  currentAssets: "300", currentLiabilities: "150", inventory: "60", totalDebt: "200", totalEquity: "250", totalAssets: "600",
};
const income = { revenue: "500", costOfGoodsSold: "300", ebitda: "100", netIncome: "40", interestExpense: "20" };
const cash = { operatingCashFlow: "80", capex: "30" };
const loan = (changes: Partial<LedgerLoanDTO> = {}): LedgerLoanDTO => ({
  id: "a", lenderName: "North Bank", principalOutstanding: "200", interestRatePct: "10", monthlyRepayment: "4",
  remainingMonths: 60, ...changes,
});
const term = (metric: CovenantDTO["metric"], thresholdValue: string, operator: "GTE" | "LTE" = "GTE"): CovenantDTO =>
  ({ loanId: "a", metric, thresholdValue, operator });
const unchanged = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

describe("assessHealth", () => {
  it("grades liquidity and solvency from the balance sheet alone", () => {
    const score = assessHealth({ ...none, ...balance }, null);
    expect(score.indicators).toEqual({
      liquidity: "healthy", solvency: "healthy", profitability: null, efficiency: null, cashFlow: null, debtServicing: null,
    });
    expect(score.ratios).toMatchObject({ currentRatio: 2, quickRatio: 1.6, workingCapital: 150, debtToEquity: 0.8 });
    expect(score.ratios).toMatchObject({
      netMarginPct: null, assetTurnover: null, roaPct: null, interestCoverage: null, freeCashFlow: null, monthlyCashBurn: null, dscr: null,
    });
    expect(score.distressGrade).toBeNull();
  });

  it("grades profitability from the income statement and waits for assets before efficiency", () => {
    const score = assessHealth({ ...none, ...income }, null);
    expect(score.ratios).toMatchObject({ grossMarginPct: 40, netMarginPct: 8, interestCoverage: 5, assetTurnover: null, roePct: null });
    expect(score.indicators).toMatchObject({ profitability: "healthy", efficiency: null, liquidity: null });
    expect(assessHealth({ ...none, ...income, ...balance }, null).ratios.assetTurnover).toBe(0.8333);
  });

  it("grades cash flow alone and never reads an unknown statement as zero", () => {
    const score = assessHealth({ ...none, ...cash }, null);
    expect(score.indicators).toEqual({
      liquidity: null, solvency: null, profitability: null, efficiency: null, cashFlow: "healthy", debtServicing: null,
    });
    expect(score.ratios).toMatchObject({ operatingCashFlow: 80, freeCashFlow: 50, monthlyCashBurn: 0, currentRatio: null });
  });

  it("locks every pillar when only a loan ledger is verified", () => {
    const score = assessHealth(none, [loan({ remainingMonths: null })]);
    expect(Object.values(score.indicators)).toEqual([null, null, null, null, null, null]);
    expect(Object.values(score.ratios).every(value => value === null)).toBe(true);
    expect(score.dscrBasis).toBe("operatingCashFlow");
  });

  it("measures DSCR with the ledger and cash flow, then grades servicing once interest is known", () => {
    const partial = assessHealth({ ...none, ...cash }, [loan()]);
    expect(partial.ratios.dscr).toBe(1.6667);
    expect(partial.indicators.debtServicing).toBeNull();
    expect(assessHealth({ ...none, ...cash, ...income }, [loan()]).indicators.debtServicing).toBe("healthy");
  });

  it("needs EBITDA for the fallback DSCR when operating cash flow is unreported", () => {
    const unreported = { ...none, ...cash, operatingCashFlow: null };
    expect(assessHealth(unreported, [loan()])).toMatchObject({ dscrBasis: "ebitdaMinusCapex", ratios: { dscr: null } });
    expect(assessHealth({ ...unreported, ...income }, [loan()]).ratios.dscr).toBe(1.4583);
  });

  it("matches the full engine exactly when every source is verified", () => {
    const statement = { ...balance, ...income, ...cash } satisfies FinancialStatementDTO;
    const { remainingMonths, ...rest } = loan();
    expect(assessHealth(statement, [loan()])).toEqual(calculateRatios(statement, [{ ...rest, remainingMonths: remainingMonths! }]));
    expect(assessHealth(statement, []).distressGrade).toBe(calculateRatios(statement, []).distressGrade);
    expect(assessHealth(statement, null).distressGrade).toBeNull();
  });
});

describe("available debt analysis", () => {
  const terms = [term("DSCR", "1.25"), term("DEBT_TO_EQUITY", "2", "LTE"), term("CURRENT_RATIO", "1.2"), term("INTEREST_COVERAGE", "3")];

  it("shows exposure and repayments from a ledger without a period or statements", () => {
    const loans = [loan({ remainingMonths: null }), loan({ id: "b", lenderName: "South Bank", principalOutstanding: "50", monthlyRepayment: "1" })];
    const impact = simulateAvailableDebt(loans, terms, none, unchanged);
    expect(impact.before).toMatchObject({
      totalDebt: 250, monthlyDebtService: 5, breachedCovenants: 0,
      dscr: null, debtToEquity: null, currentRatio: null, interestCoverage: null,
    });
    expect(impact.after).toEqual(impact.before);
    expect(impact.covenants).toEqual([]);
    expect(unassessedCovenants(terms, none)).toEqual(terms);
  });

  it("tests each covenant only when its own inputs are verified", () => {
    const statement = { ...none, ...balance };
    const impact = simulateAvailableDebt([loan()], terms, statement, unchanged);
    expect(impact.covenants.map(row => row.metric)).toEqual(["DEBT_TO_EQUITY", "CURRENT_RATIO"]);
    expect(impact.before).toMatchObject({ debtToEquity: 0.8, currentRatio: 2, dscr: null, interestCoverage: null });
    expect(unassessedCovenants(terms, statement).map(row => row.metric)).toEqual(["DSCR", "INTEREST_COVERAGE"]);
    const fallback = { ...none, ...income, capex: "30" };
    expect(unassessedCovenants(terms, fallback).map(row => row.metric)).toEqual(["DEBT_TO_EQUITY", "CURRENT_RATIO"]);
  });

  it("returns the original simulation unchanged for a complete profile", () => {
    const statement = { ...balance, ...income, ...cash };
    const scenario = { rateReductionBps: 100, tenureExtensionMonths: 12, principalPaydownFromCash: 25 };
    const { remainingMonths, ...rest } = loan();
    expect(simulateAvailableDebt([loan()], terms, statement, scenario))
      .toEqual(simulateDebt([{ ...rest, remainingMonths: remainingMonths! }], terms, statement, scenario));
  });

  it("refuses new terms without a usable remaining term", () => {
    const statement = { ...none, ...balance };
    for (const remainingMonths of [null, 0]) {
      expect(canRestructure([loan({ remainingMonths })])).toBe(false);
      expect(() => simulateAvailableDebt([loan({ remainingMonths })], [], statement, { ...unchanged, rateReductionBps: 25 })).toThrow(RangeError);
    }
    const repaid = loan({ principalOutstanding: "0", monthlyRepayment: "0", remainingMonths: null });
    expect(canRestructure([repaid, loan()])).toBe(true);
    expect(simulateAvailableDebt([repaid], [], statement, { ...unchanged, tenureExtensionMonths: 6 }).after.totalDebt).toBe(0);
  });

  it("treats an outstanding balance at maturity as out of date", () => {
    expect(isMatured(loan({ remainingMonths: 0 }))).toBe(true);
    expect(isMatured(loan({ remainingMonths: 0, principalOutstanding: "0" }))).toBe(false);
    expect(isMatured(loan({ remainingMonths: null }))).toBe(false);
  });
});

it("measures completeness by usable records", () => {
  expect(profileCompleteness(["verified", "missing", "missing", "missing", "missing", "missing"])).toEqual({ completed: 1, total: 6, pct: 17 });
  expect(profileCompleteness(["verified", "verified", "verified", "not_required", "verified", "renewal"])).toEqual({ completed: 5, total: 6, pct: 83 });
  expect(profileCompleteness(Array(6).fill("verified")).pct).toBe(100);
});
