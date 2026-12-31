import { describe, expect, it } from "vitest";
import { debtMatchesLedger, ledgerPrincipal, remainingMonths, simulateDebt, simulateRefinancing, type CovenantDTO, type DebtScenarioInput } from "../debt";
import { evaluatePortfolio } from "../capital";
import { simulateSurvival } from "../survival";
import { calculateRatios } from "../ratios";
import { dec } from "../utils";
import {
  demoCovenants, demoLoans, demoProjects, demoStatement, demoSurvival, healthyLoans, healthyStatement,
} from "./fixtures";

const baseline: DebtScenarioInput = {
  principalPaydownFromCash: 0, rateReductionBps: 0, tenureExtensionMonths: 0,
};
const hurdles: CovenantDTO[] = [
  { loanId: "term", metric: "DSCR", operator: "GTE", thresholdValue: "1.50" },
  { loanId: "term", metric: "DEBT_TO_EQUITY", operator: "LTE", thresholdValue: "0.40" },
  { loanId: "term", metric: "CURRENT_RATIO", operator: "GTE", thresholdValue: "2" },
  { loanId: "term", metric: "INTEREST_COVERAGE", operator: "GTE", thresholdValue: "12.5" },
];
const loan = healthyLoans[0]!;

describe("terms for a single facility", () => {
  const terms = { ...baseline, rateReductionBps: 100, tenureExtensionMonths: 24 };
  it("changes only the selected facility and leaves every other repayment at its contract", () => {
    const target = demoLoans[0]!;
    const one = simulateDebt(demoLoans, demoCovenants, demoStatement, { ...terms, loanId: target.id });
    const all = simulateDebt(demoLoans, demoCovenants, demoStatement, terms);
    for (const row of one.allocations) {
      const everywhere = all.allocations.find(item => item.loanId === row.loanId)!;
      if (row.loanId === target.id) expect(row).toEqual(everywhere);
      else expect([row.afterMonthlyPayment, row.afterRatePct]).toEqual([row.beforeMonthlyPayment, row.beforeRatePct]);
    }
    expect(Number(one.after.monthlyDebtService)).toBeGreaterThan(Number(all.after.monthlyDebtService));
    expect(simulateDebt(demoLoans, demoCovenants, demoStatement, { ...terms, loanId: null })).toEqual(all);
  });
  it("rejects a facility outside the ledger", () => {
    expect(() => simulateDebt(demoLoans, demoCovenants, demoStatement, { ...terms, loanId: "gone" })).toThrow("unknown loan");
  });
  it("moves scheduled principal beyond the year only when every facility is extended", () => {
    const moved = (loanId?: string) => simulateRefinancing(demoLoans, demoCovenants, demoStatement, { ...terms, loanId }, 40).refinancedPrincipal;
    expect(moved()).toBe(40);
    expect(moved(demoLoans[0]!.id)).toBe(0);
  });
});

describe("debt service and covenants", () => {
  it("anchors verified obligations to the reporting period and reconciles principal", () => {
    expect(ledgerPrincipal([{ principalOutstanding: "0.1" }, { principalOutstanding: "0.2" }])).toBe("0.30");
    expect(remainingMonths("2025-03-31", "2032-03-07")).toBe(84);
    expect(remainingMonths("2025-03-31", "2025-01-15")).toBe(0);
    expect(() => remainingMonths("2025-02-30", "2032-03-07")).toThrow("Invalid loan date");
    expect(debtMatchesLedger(demoStatement, demoLoans)).toBe(true);
    expect(debtMatchesLedger(demoStatement, demoLoans.slice(1))).toBe(false);
  });
  it("reconciles Radar and Debt Lab and applies selected cash sources exactly once", () => {
    const radar = calculateRatios(demoStatement, demoLoans);
    const release = simulateSurvival(demoSurvival, {
      revenueDropPct: 0, arDelayDays: 0, arTightenDays: 2, inventoryCutDays: 2, apStretchDays: 1,
    });
    const portfolio = evaluatePortfolio(demoProjects.map((p) =>
      p.name === "Urban Charging Hubs" ? { ...p, decision: "exit" } : p,
    ));
    const result = simulateDebt(demoLoans, demoCovenants, demoStatement, {
      ...baseline,
      principalPaydownFromCash: dec(release.workingCapitalUnlocked).plus(portfolio.freedCashFromExits),
    });
    expect(result.before.dscr).toBe(radar.ratios.dscr);
    expect(result.before.interestCoverage).toBe(radar.ratios.interestCoverage);
    expect(result.before.debtToEquity).toBe(radar.ratios.debtToEquity);
    expect(result.appliedPaydown).toBe(93.5);
    expect(result.after.totalDebt).toBe(1206.5);
    expect(result.allocations[0]?.afterPrincipal).toBe(16.5);
    expect(simulateDebt(demoLoans, demoCovenants, demoStatement, baseline).after).toEqual(result.before);
  });

  it("preserves contractual payments at baseline and passes both inclusive boundaries", () => {
    const result = simulateDebt(healthyLoans, hurdles, healthyStatement, baseline);
    expect(result.before).toEqual({
      breachedCovenants: 0,
      totalDebt: 240, weightedAvgInterestPct: 10, monthlyDebtService: 10,
      annualDebtService: 120, dscr: 1.5, debtToEquity: 0.4, currentRatio: 2, interestCoverage: 12.5,
    });
    expect(result.after).toEqual(result.before);
    expect(result.covenants).toHaveLength(4);
    for (const covenant of result.covenants) {
      expect(covenant).toMatchObject({
        loanName: "Term lender", beforeStatus: "pass", afterStatus: "pass", cured: false,
      });
    }
  });

  it("checks unrounded numbers even when the display rounds up to the threshold", () => {
    const result = simulateDebt(healthyLoans, hurdles, {
      ...healthyStatement, operatingCashFlow: "179.9999",
    }, baseline);
    expect(result.covenants[0]).toMatchObject({
      beforeValue: 1.5, threshold: 1.5, beforeStatus: "breach", afterStatus: "breach", cured: false,
    });
  });

  it.each([
    ["1507.49", "breach", "pass"],
    ["1507.50", "pass", "pass"],
    ["1507.51", "pass", "breach"],
  ])("keeps both DSCR boundaries exact after repricing at OCF %s", (operatingCashFlow, floor, ceiling) => {
    const result = simulateDebt([
      { ...loan, principalOutstanding: 100, interestRatePct: 7, remainingMonths: 1, monthlyRepayment: 102 },
    ], [
      { loanId: loan.id, metric: "DSCR", operator: "GTE", thresholdValue: "1.25" },
      { loanId: loan.id, metric: "DSCR", operator: "LTE", thresholdValue: "1.25" },
    ], { ...healthyStatement, totalDebt: 100, operatingCashFlow }, { ...baseline, rateReductionBps: 100 });
    expect(result.after).toMatchObject({ annualDebtService: 1206, monthlyDebtService: 100.5, dscr: 1.25 });
    expect(result.covenants.map(row => row.afterStatus)).toEqual([floor, ceiling]);
  });

  it("preserves exact annual service with a repeating monthly rate and two installments", () => {
    // At 2%, the two-payment annuity factor has denominator 1202 + 1200.
    // Principal 2402 cancels that factor. Annual service is 1202 squared divided by 100.
    const result = simulateDebt([
      { ...loan, principalOutstanding: 2402, interestRatePct: 3, remainingMonths: 2, monthlyRepayment: 1300 },
    ], [{ loanId: loan.id, metric: "DSCR", operator: "GTE", thresholdValue: "1.25" }],
    { ...healthyStatement, totalDebt: 2402, operatingCashFlow: "18060.05" },
    { ...baseline, rateReductionBps: 100 });
    expect(result.after).toMatchObject({ annualDebtService: 14448.04, monthlyDebtService: 1204, dscr: 1.25 });
    expect(result.covenants[0]).toMatchObject({ afterStatus: "pass", cured: true });
  });

  it.each([1, 50, 500])("preserves repeating annual service across %i seven-month facilities", count => {
    const loans = Array.from({ length: count }, (_, index) => ({
      ...loan, id: String(index), principalOutstanding: 2, remainingMonths: 7, interestRatePct: 1,
    }));
    // At 0%, annual service per facility is 24/7. OCF of 2.40 per facility gives 0.7 exactly.
    const result = simulateDebt(loans, [
      { loanId: "0", metric: "DSCR", operator: "GTE", thresholdValue: "0.70" },
      { loanId: "0", metric: "DSCR", operator: "LTE", thresholdValue: "0.70" },
    ], { ...healthyStatement, totalDebt: dec(count).mul(2), operatingCashFlow: dec(count).mul("2.4") },
    { ...baseline, rateReductionBps: 100 });
    expect(result.after).toMatchObject({ dscr: 0.7, breachedCovenants: 0 });
  });

  it("handles a 500-loan book near the four-digit year limit", () => {
    const loans = Array.from({ length: 500 }, (_, index) => ({
      ...loan, id: String(index), principalOutstanding: 2, remainingMonths: 119999 - index, interestRatePct: 4,
    }));
    // At 3%, principal amortization over this horizon is far below a cent.
    const result = simulateDebt(loans, [], { ...healthyStatement, totalDebt: 1000 },
      { ...baseline, rateReductionBps: 100 });
    expect(result.after).toMatchObject({ monthlyDebtService: 2.5, annualDebtService: 30, dscr: 6 });
  });

  it.each([
    ["2.9999", 3], ["3.0000", 3.01], ["3.0001", 3.01],
  ])("rounds monthly service once around half a cent at original rate %s", (interestRatePct, expected) => {
    const result = simulateDebt([
      { ...loan, principalOutstanding: 3, remainingMonths: 1, monthlyRepayment: "3.01", interestRatePct },
    ], [], { ...healthyStatement, totalDebt: 3 }, { ...baseline, rateReductionBps: 100 });
    expect(result.after.monthlyDebtService).toBe(expected);
    expect(result.allocations[0]?.afterMonthlyPayment).toBe(expected);
    expect(result.after.annualDebtService).toBe(36.06);
  });

  it("applies exact exit cash across JSON even when a number would round the last cent up", () => {
    const amount = "70368744177664.01";
    const portfolio = evaluatePortfolio([
      { ...demoProjects[0]!, decision: "exit", liquidationValue: amount },
    ]);
    expect(portfolio.projects[0]?.liquidationValue).toBe(amount);
    const cash = JSON.parse(JSON.stringify(portfolio)).freedCashFromExits;
    expect(cash).toBe(amount);
    const result = simulateDebt([{ ...loan, principalOutstanding: amount }], [],
      { ...healthyStatement, totalDebt: amount }, { ...baseline, principalPaydownFromCash: cash });
    expect(result).toMatchObject({
      before: { totalDebt: amount }, after: { totalDebt: 0 }, appliedPaydown: amount, unappliedCash: 0,
      allocations: [{ beforePrincipal: amount, afterPrincipal: 0, principalPaydown: amount }],
    });
  });

  it("pays off Gensol's bridge first and reprices remaining balances at the extended terms", () => {
    const original = structuredClone(demoLoans);
    const result = simulateDebt(demoLoans, demoCovenants, demoStatement, {
      principalPaydownFromCash: "150", rateReductionBps: 200, tenureExtensionMonths: 12,
    });
    expect(demoLoans).toEqual(original);
    expect(result.before).toEqual({
      breachedCovenants: 3,
      totalDebt: 1300, weightedAvgInterestPct: 12.3346, monthlyDebtService: 28.6,
      annualDebtService: 343.2, debtToEquity: 3.25, dscr: 0.6556, currentRatio: 0.88, interestCoverage: 1.75,
    });
    expect(result.after).toEqual({
      breachedCovenants: 2,
      totalDebt: 1150, weightedAvgInterestPct: 10.087, monthlyDebtService: 19.91,
      annualDebtService: 238.88, debtToEquity: 2.875, dscr: 0.9419, currentRatio: 0.88, interestCoverage: 2.4191,
    });
    expect(result.appliedPaydown).toBe(150);
    expect(result.unappliedCash).toBe(0);
    expect(result.allocations).toMatchObject([
      { beforeRatePct: 14.5, principalPaydown: 110, afterPrincipal: 0, afterMonthlyPayment: 0 },
      { beforeRatePct: 13.5, principalPaydown: 40, afterPrincipal: 210, afterMonthlyPayment: 4.62 },
      { beforeRatePct: 12.25, principalPaydown: 0, afterRatePct: 10.25, afterMonthlyPayment: 6.34 },
      { beforeRatePct: 11.5, principalPaydown: 0, afterRatePct: 9.5, afterMonthlyPayment: 8.95 },
    ]);
    expect(result.covenants).toMatchObject([
      { loanName: "Western Mobility Finance", metric: "DSCR", beforeStatus: "breach", afterStatus: "breach", cured: false },
      { loanName: "Sunridge Infrastructure Bank", metric: "DEBT_TO_EQUITY", beforeStatus: "breach", afterStatus: "pass", cured: true },
      { metric: "CURRENT_RATIO", beforeStatus: "breach", afterStatus: "breach", cured: false },
      { metric: "INTEREST_COVERAGE", beforeStatus: "pass", afterStatus: "pass", cured: false },
    ]);
  });

  it("preserves input order for ties and does not recast untouched facilities", () => {
    const result = simulateDebt([loan, { ...loan, id: "second" }], [], {
      ...healthyStatement, totalDebt: 480,
    }, { ...baseline, principalPaydownFromCash: "239.99" });
    expect(result.allocations).toMatchObject([
      { loanId: "term", afterPrincipal: 0.01 },
      { loanId: "second", afterPrincipal: 240, afterMonthlyPayment: 10 },
    ]);
  });

  it("caps excess cash at outstanding principal and records payoff exemptions", () => {
    const result = simulateDebt(demoLoans, demoCovenants, demoStatement, {
      ...baseline, principalPaydownFromCash: 1450,
    });
    expect(result.appliedPaydown).toBe(1300);
    expect(result.unappliedCash).toBe(150);
    expect(result.after).toEqual({
      breachedCovenants: 1,
      totalDebt: 0, weightedAvgInterestPct: null, monthlyDebtService: 0,
      annualDebtService: 0, debtToEquity: 0, dscr: null, currentRatio: 0.88, interestCoverage: null,
    });
    expect(result.covenants[0]).toMatchObject({
      afterValue: null, afterStatus: "pass", afterReason: "debt_paid_off", cured: true,
    });
    expect(result.covenants[3]).toMatchObject({ afterReason: "debt_paid_off", cured: false });
    expect(result.covenants[2]?.afterStatus).toBe("breach");
  });

  it("floors reduced rates at zero and applies straight-line repayment", () => {
    const result = simulateDebt(healthyLoans, hurdles, healthyStatement, {
      rateReductionBps: 1200, tenureExtensionMonths: 3, principalPaydownFromCash: 30,
    });
    expect(result.after).toMatchObject({
      totalDebt: 210, weightedAvgInterestPct: 0, monthlyDebtService: 7, annualDebtService: 84,
      interestCoverage: null,
    });
    expect(result.covenants[3]).toMatchObject({ afterStatus: "breach", afterReason: "unavailable" });
  });

  it.each([0, -20])("guards equity %s and zero interest, service and current liabilities", (totalEquity) => {
    const result = simulateDebt([{ ...loan, monthlyRepayment: 0 }], hurdles, {
      ...healthyStatement, totalEquity, interestExpense: 0, currentLiabilities: 0,
    }, baseline);
    for (const covenant of result.covenants) {
      expect(covenant).toMatchObject({
        beforeValue: null, afterValue: null, beforeReason: "unavailable",
        beforeStatus: "breach", afterStatus: "breach", cured: false,
      });
    }
  });

  it("does not create debt or a synthetic rate when the loan book is empty", () => {
    const result = simulateDebt([], [], { ...healthyStatement, totalDebt: 0, interestExpense: 0 }, {
      ...baseline, principalPaydownFromCash: 1,
    });
    expect(result.before).toEqual(result.after);
    expect(result.after.weightedAvgInterestPct).toBeNull();
    expect(result.unappliedCash).toBe(1);
  });

  it("rejects invalid terms, negative amounts and broken facility references", () => {
    expect(() => simulateDebt(healthyLoans, [], healthyStatement, {
      ...baseline, principalPaydownFromCash: -1,
    })).toThrow("nonnegative");
    expect(() => simulateDebt(healthyLoans, [], healthyStatement, {
      ...baseline, tenureExtensionMonths: 1.5,
    })).toThrow("whole months");
    expect(() => simulateDebt([{ ...loan, remainingMonths: 0 }], [], healthyStatement, baseline))
      .toThrow("positive term");
    expect(() => simulateDebt([loan, loan], [], healthyStatement, baseline)).toThrow("Duplicate loan");
    expect(() => simulateDebt([], hurdles, healthyStatement, baseline)).toThrow("unknown loan");
  });
});
