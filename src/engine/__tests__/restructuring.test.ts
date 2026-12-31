import { describe, expect, it } from "vitest";
import { changesTerms, simulateDebt, simulateRefinancing, type DebtScenarioInput, type FacilityTerms } from "../debt";
import { datedLoans, simulateAvailableDebt } from "../partial";
import type { LoanDTO } from "../ratios";
import { contractualRepayment, phasedRepayment } from "../repayment";
import { cashAfterPlan, cashShortfall, compareRestructuring, lifetimeCost, planReach } from "../restructuring";
import { dec } from "../utils";
import { demoCovenants, demoLoans, demoStatement, healthyStatement } from "./fixtures";

const none: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };
const same: FacilityTerms = {
  rateReductionBps: 0, refinanceRatePct: null, tenureExtensionMonths: 0, prepayment: 0,
  moratoriumMonths: 0, interestOnlyMonths: 0, balloonPct: 0, feePct: 0,
};
// 120 over 60 months at 12% is a level payment of 2.669.
const loan: LoanDTO = {
  id: "a", lenderName: "North", principalOutstanding: 120, interestRatePct: 12, monthlyRepayment: "2.67", remainingMonths: 60,
};
const other: LoanDTO = { ...loan, id: "b", lenderName: "West", principalOutstanding: 80, interestRatePct: 10, monthlyRepayment: "1.70" };
const statement = { ...healthyStatement, totalDebt: 200 };
const run = (terms: Partial<FacilityTerms>, scenario: Partial<DebtScenarioInput> = {}, loans = [loan, other]) =>
  simulateDebt(loans, [{ loanId: "a", metric: "DSCR", operator: "GTE", thresholdValue: 3.5 }], statement,
    { ...none, ...scenario, facilities: { a: { ...same, ...terms } } });
const row = (result: ReturnType<typeof simulateDebt>, id = "a") => result.allocations.find(item => item.loanId === id)!;

/** Walk every month in ordinary numbers, independently of the closed form. */
function walk(principal: number, ratePct: number, months: number, terms: Partial<FacilityTerms>, payment: number) {
  let balance = principal;
  let interest = 0;
  let firstYear = 0;
  const balloon = principal * Number(terms.balloonPct ?? 0) / 100;
  for (let month = 1; month <= months; month++) {
    const accrued = balance * ratePct / 1200;
    interest += accrued;
    const relief = month <= (terms.moratoriumMonths ?? 0) ? 0
      : month <= (terms.moratoriumMonths ?? 0) + (terms.interestOnlyMonths ?? 0) ? accrued : payment;
    const paid = relief + (month === months ? balloon : 0);
    if (month <= 12) firstYear += paid;
    balance += accrued - paid;
  }
  return { balance, interest, firstYear };
}

describe("repayment profiles", () => {
  it.each([
    [12, 60, {}], [12, 60, { moratoriumMonths: 6 }], [12, 60, { interestOnlyMonths: 18 }], [12, 72, { balloonPct: 40 }],
    [9.75, 84, { moratoriumMonths: 9, interestOnlyMonths: 12, balloonPct: 25 }], [0, 40, { moratoriumMonths: 3, balloonPct: 10 }],
    [11, 10, { interestOnlyMonths: 4, balloonPct: 50 }], [14, 24, { interestOnlyMonths: 12, balloonPct: 100 }],
  ])("repays the balance exactly at %s%% over %s months with %j", (rate, months, terms) => {
    const result = phasedRepayment(dec(120), dec(rate), dec(months), { ...same, ...terms });
    const check = walk(120, rate, months, terms, result.payment.toNumber());
    expect(check.balance).toBeCloseTo(0, 6);
    expect(result.interest.toNumber()).toBeCloseTo(check.interest, 6);
    expect(result.firstYear.toNumber()).toBeCloseTo(check.firstYear, 6);
  });

  it("shortens relief so one level payment remains", () => {
    expect(phasedRepayment(dec(10), dec(12), dec(6), { ...same, moratoriumMonths: 4, interestOnlyMonths: 9 }))
      .toMatchObject({ moratoriumMonths: 4, interestOnlyMonths: 1 });
    expect(phasedRepayment(dec(10), dec(12), dec(6), { ...same, moratoriumMonths: 12, interestOnlyMonths: 9 }))
      .toMatchObject({ moratoriumMonths: 5, interestOnlyMonths: 0 });
  });

  it("measures interest on the current instalment, including an early finish or a residual", () => {
    const early = contractualRepayment(dec(100), dec(12), dec(51), dec(12));
    // 101 less 51 leaves 50, whose interest and balance the second instalment clears.
    expect(early.interest.toNumber()).toBe(1.5);
    expect(early.residual.isZero()).toBe(true);
    const short = contractualRepayment(dec(100), dec(12), dec(1), dec(12));
    expect([short.interest.toNumber(), short.residual.toNumber()]).toEqual([12, 100]);
  });
});

describe("lender-by-lender restructuring", () => {
  it("matches the common simulator when a lender's own terms are only a rate cut and extension", () => {
    const terms = { rateReductionBps: 150, tenureExtensionMonths: 24 };
    const shared = simulateDebt(demoLoans, demoCovenants, demoStatement, { ...none, ...terms, loanId: demoLoans[1]!.id });
    const own = simulateDebt(demoLoans, demoCovenants, demoStatement, { ...none, facilities: { [demoLoans[1]!.id]: { ...same, ...terms } } });
    expect(own).toEqual(shared);
    const facilities = Object.fromEntries(demoLoans.map(item => [item.id, { ...same, ...terms }]));
    expect(simulateDebt(demoLoans, demoCovenants, demoStatement, { ...none, facilities }))
      .toEqual(simulateDebt(demoLoans, demoCovenants, demoStatement, { ...none, ...terms }));
  });

  it("keeps each lender independent and replaces the common terms", () => {
    const result = run({ tenureExtensionMonths: 12 }, { rateReductionBps: 200 });
    expect(row(result)).toMatchObject({ afterRatePct: 12, afterTermMonths: 72 });
    expect(row(result, "b")).toMatchObject({ afterRatePct: 8, afterTermMonths: 60 });
  });

  it("averages a moratorium over the next 12 months and reports the service that follows it", () => {
    const result = run({ moratoriumMonths: 6 }, {}, [loan]);
    const balance = 120 * 1.01 ** 6;
    const payment = balance * 0.01 / (1 - 1.01 ** -54);
    expect(row(result)).toMatchObject({
      afterMonthlyPayment: Math.round(payment * 50) / 100,
      relief: { moratoriumMonths: 6, interestOnlyMonths: 0, capitalisedInterest: 7.38, balloon: 0, settledMonthlyPayment: Math.round(payment * 100) / 100 },
    });
    expect(result.after.dscr).toBeCloseTo(180 / (payment * 6), 3);
    expect(result.afterRelief).toEqual({ months: 6, monthlyDebtService: 3.06, dscr: 4.8949, breachedDscrCovenants: 0 });
    expect(180 / (payment * 12)).toBeCloseTo(4.8949, 4);
    // The covenant passes during relief and fails once full payments resume.
    const strict = simulateDebt([loan], [{ loanId: "a", metric: "DSCR", operator: "GTE", thresholdValue: 6 },
      { loanId: "a", metric: "DEBT_TO_EQUITY", operator: "LTE", thresholdValue: 0.1 }], statement,
    { ...none, facilities: { a: { ...same, moratoriumMonths: 6 } } });
    expect(strict.after.breachedCovenants).toBe(1);
    expect(strict.afterRelief!.breachedDscrCovenants).toBe(1);
  });

  it("charges interest only, then repays a balloon at maturity", () => {
    const result = run({ interestOnlyMonths: 12, balloonPct: 50 }, {}, [loan]);
    expect(row(result)).toMatchObject({ afterMonthlyPayment: 1.2, relief: { balloon: 60, capitalisedInterest: 0 } });
    expect(run({ balloonPct: 50 }, {}, [loan])).toMatchObject({ afterRelief: null, allocations: [{ relief: { balloon: 60 } }] });
  });

  it("replaces the contract rate when refinanced, even with a higher rate", () => {
    expect(row(run({ refinanceRatePct: 9, rateReductionBps: 300 })).afterRatePct).toBe(9);
    expect(row(run({ refinanceRatePct: 14 })).afterRatePct).toBe(14);
    const consolidated = simulateDebt([loan, other], [], statement, { ...none, facilities: {
      a: { ...same, refinanceRatePct: 9.5 }, b: { ...same, refinanceRatePct: 9.5 } } });
    expect(consolidated.after.weightedAvgInterestPct).toBe(9.5);
  });

  it("charges fees on the balance when terms change and on the prepayment otherwise", () => {
    expect(run({ feePct: 1.5, rateReductionBps: 100 }).fees).toBe(1.8);
    expect(run({ feePct: 1.5, prepayment: 20 }).fees).toBe(0.3);
    expect(run({ feePct: 1.5, prepayment: 20, moratoriumMonths: 3 }).fees).toBe(1.8);
    expect(run({ feePct: 1.5 })).toMatchObject({ fees: 0, cashFromBalance: 0 });
  });

  it("spends exit proceeds once: agreed prepayments and fees, then the highest rate", () => {
    const terms = { prepayment: 20, feePct: 1 };
    const covered = simulateDebt([loan, other], [], statement, { ...none, principalPaydownFromCash: 30, facilities: { b: { ...same, ...terms } } });
    expect(covered).toMatchObject({ fees: 0.2, cashFromBalance: 0, unappliedCash: 0, appliedPaydown: 29.8 });
    expect([row(covered).principalPaydown, row(covered, "b").principalPaydown]).toEqual([9.8, 20]);
    const partly = run(terms, { principalPaydownFromCash: 15 });
    expect(partly).toMatchObject({ fees: 0.2, cashFromBalance: 5.2, appliedPaydown: 20, unappliedCash: 0 });
    // Company cash leaves current assets: (360 - 5.2) / 180.
    expect(partly.after.currentRatio).toBe(1.9711);
    // A prepayment never exceeds the balance.
    expect(run({ prepayment: 500, moratoriumMonths: 6 }, {}, [loan])).toMatchObject({
      appliedPaydown: 120, cashFromBalance: 120, after: { totalDebt: 0, dscr: null }, allocations: [{ relief: null, afterMonthlyPayment: 0 }],
    });
  });

  it("compares lifetime cost across the baseline, each lever and the combined plan", () => {
    const scenario: DebtScenarioInput = { ...none, rateReductionBps: 100, facilities: {
      a: { ...same, rateReductionBps: 200, tenureExtensionMonths: 24, prepayment: 10, moratoriumMonths: 3, feePct: 1 } } };
    const simulate = (terms: DebtScenarioInput) => simulateDebt([loan, other], [], statement, terms);
    const { baseline, rate, tenure, combined } = compareRestructuring([loan, other], scenario, simulate);
    expect(baseline).toMatchObject({ monthlyDebtService: 4.37, fees: 0, extraCost: 0, dueAtMaturity: 0 });
    expect(rate!.lifetimeInterest).toBeLessThan(Number(baseline!.lifetimeInterest));
    expect(rate).toMatchObject({ fees: 1.2, monthlyDebtService: simulate({ ...none, rateReductionBps: 100,
      facilities: { a: { ...same, rateReductionBps: 200, feePct: 1 } } }).after.monthlyDebtService });
    // A longer term lowers each payment and raises the total interest.
    expect(tenure!.monthlyDebtService).toBeLessThan(Number(baseline!.monthlyDebtService));
    expect(tenure!.lifetimeInterest).toBeGreaterThan(Number(baseline!.lifetimeInterest));
    expect(tenure!.extraCost).toBeCloseTo(Number(tenure!.lifetimeInterest) - Number(baseline!.lifetimeInterest) + 1.2, 1);
    const cost = lifetimeCost([loan, other], scenario);
    expect(combined).toMatchObject({ lifetimeInterest: cost.interest, fees: cost.fees, dueAtMaturity: cost.dueAtMaturity });
    expect(simulate(scenario).after).toMatchObject({ dscr: combined!.dscr, breachedCovenants: combined!.breachedCovenants });
  });

  it("leaves an unset lever empty instead of repeating the baseline", () => {
    const simulate = (terms: DebtScenarioInput) => simulateDebt([loan], [], statement, terms);
    expect(compareRestructuring([loan], none, simulate)).toMatchObject({ baseline: { fees: 0 }, rate: null, tenure: null, combined: null });
    expect(compareRestructuring([loan], { ...none, tenureExtensionMonths: 12 }, simulate)).toMatchObject({ rate: null, tenure: { key: "tenure" }, combined: { key: "combined" } });
  });

  it("reports each facility's interest, balloons and residuals", () => {
    const cost = lifetimeCost([loan, { ...other, monthlyRepayment: 1 }], { ...none, facilities: { a: { ...same, balloonPct: 25 } } });
    const residual = 80 * (1 + 10 / 1200) ** 60 - ((1 + 10 / 1200) ** 60 - 1) / (10 / 1200);
    expect(Number(cost.dueAtMaturity)).toBeCloseTo(30 + residual, 1);
    expect(cost.facilities.map(item => item.loanId)).toEqual(["a", "b"]);
    const [changed, kept] = cost.facilities;
    expect(changed!.interestAfter).toBeGreaterThan(Number(changed!.interestBefore));
    expect(kept!.interestAfter).toBe(kept!.interestBefore);
    const repaid = lifetimeCost([loan], { ...none, principalPaydownFromCash: 120 });
    expect(repaid).toMatchObject({ interest: 0, dueAtMaturity: 0 });
  });

  it("moves the demo's scheduled principal only when every lender's term is long enough", () => {
    const moved = (scenario: Partial<DebtScenarioInput>) =>
      simulateRefinancing([loan, other], [], statement, { ...none, ...scenario }, 40).refinancedPrincipal;
    const year = { ...same, tenureExtensionMonths: 12 };
    expect(moved({ facilities: { a: year, b: year } })).toBe(40);
    expect(moved({ tenureExtensionMonths: 12, facilities: { a: year } })).toBe(40);
    expect(moved({ tenureExtensionMonths: 12, facilities: { a: same } })).toBe(0);
    expect(simulateRefinancing([], [], { ...statement, totalDebt: 0 }, { ...none, tenureExtensionMonths: 6 }, 40).refinancedPrincipal).toBe(0);
  });

  it("needs a verified close for lender terms and masks coverage it cannot calculate", () => {
    const facilities = { a: { ...same, moratoriumMonths: 6 } };
    expect(changesTerms({ ...none, facilities: { a: same } })).toBe(false);
    for (const change of [{ refinanceRatePct: 0 }, { feePct: 1 }, { prepayment: 1 }, { balloonPct: 5 }]) {
      expect(changesTerms({ ...none, facilities: { a: { ...same, ...change } } })).toBe(true);
    }
    expect(() => simulateAvailableDebt([{ ...loan, remainingMonths: null }], [], statement, { ...none, facilities })).toThrow(RangeError);
    const partial = simulateAvailableDebt([loan], [], { ...statement, operatingCashFlow: null, ebitda: null }, { ...none, facilities });
    expect(partial).toMatchObject({ after: { dscr: null }, afterRelief: { months: 6, dscr: null, monthlyDebtService: 3.06 } });
    expect(simulateAvailableDebt([loan], [], statement, { ...none, facilities }).afterRelief!.dscr).toBe(4.8949);
  });

  it("compares lifetime cost only when every open loan has a remaining term", () => {
    const undated = { ...loan, remainingMonths: null };
    expect(datedLoans([loan, undated])).toBeNull();
    expect(datedLoans([loan, { ...undated, principalOutstanding: 0 }])!.map(row => row.remainingMonths)).toEqual([60, 0]);
  });

  it("rejects unknown lenders and terms outside the model", () => {
    expect(() => run({}, {}, [other])).toThrow("unknown loan");
    for (const change of [{ balloonPct: 101 }, { feePct: 101 }, { prepayment: -1 }, { moratoriumMonths: 0.5 }, { interestOnlyMonths: -1 }]) {
      expect(() => run(change), JSON.stringify(change)).toThrow(RangeError);
    }
  });

  it("states the cash a plan needs beyond the verified balance", () => {
    expect(cashShortfall("25.50", "18.50")).toBe(7);
    expect(cashShortfall(5, "18.50")).toBe(0);
    expect(cashShortfall(5, null)).toBeNull();
    expect(cashAfterPlan("5.50", "18.50")).toBe(13);
    expect(cashAfterPlan("25.50", "18.50")).toBe(0);
    expect(cashAfterPlan(5, null)).toBeNull();
  });

  it("names the lenders a plan changes and never reports a higher payment as a saving", () => {
    const lower = run({ rateReductionBps: 200 });
    const reach = planReach([loan, other], { ...none, facilities: { a: { ...same, rateReductionBps: 200 } } }, lower);
    expect(reach.loanIds).toEqual(["a"]);
    expect(Number(reach.monthlySaving)).toBeCloseTo(Number(lower.before.monthlyDebtService) - Number(lower.after.monthlyDebtService), 2);
    expect(Number(reach.monthlySaving)).toBeGreaterThan(0);
    expect(planReach([loan, other], none, { before: { monthlyDebtService: 4 }, after: { monthlyDebtService: 5 } })).toEqual({ loanIds: [], monthlySaving: 0 });
  });
});
