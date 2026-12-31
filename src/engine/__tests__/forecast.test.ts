import { describe, expect, it } from "vitest";
import { gensolDemo } from "@/fixtures/gensol";
import type { FacilityTerms } from "../debt";
import {
  buildForecast, debtServiceSchedule, operatingRunRate, prefillForecast, rollForward, sourceOf, weekStarts, weekVariance, workingCapitalDays,
  type ForecastLoan, type ForecastRecords, type ForecastState,
} from "../forecast";
import { horizons, simulateSurvival } from "../survival";
import { demoLoans, demoStatement, demoSurvival } from "./fixtures";

const maturity = new Map(gensolDemo.loans.map(loan => [loan.id, loan.maturityDate]));
const loans: ForecastLoan[] = demoLoans.map(loan => ({ ...loan, maturityDate: maturity.get(loan.id)! }));
const records: ForecastRecords = { periodEnd: "2025-03-31", statement: demoStatement, loans };
const state: ForecastState = { horizon: 13, prefilled: false, edits: {}, actuals: [], planWeek: null };
const confirmed = demoSurvival.weeklyScheduleJson;
const starts = (count: number) => weekStarts("2025-04-01", count);
const none = { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0 };
const same: FacilityTerms = {
  rateReductionBps: 0, refinanceRatePct: null, tenureExtensionMonths: 0, prepayment: 0,
  moratoriumMonths: 0, interestOnlyMonths: 0, balloonPct: 0, feePct: 0,
};
const noChange = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };
const loan = (row: Partial<ForecastLoan>): ForecastLoan => ({
  id: "a", lenderName: "North", principalOutstanding: 120, interestRatePct: 0, monthlyRepayment: 10, remainingMonths: 12, maturityDate: "2026-03-31", ...row,
});
const service = (row: Partial<ForecastLoan>, count = 52, terms?: Partial<FacilityTerms>) =>
  debtServiceSchedule({ periodEnd: "2025-03-31", loans: [loan(row)] }, starts(count), terms && { ...noChange, facilities: { a: { ...same, ...terms } } })!;
const paid = (weeks: string[]) => weeks.filter(value => Number(value) > 0);
const add = (values: (string | number)[]) => Math.round(values.reduce<number>((sum, value) => sum + Number(value), 0) * 100) / 100;

describe("verified weekly averages", () => {
  it("spreads the income statement over a year of days and keeps cost of goods apart from expenses", () => {
    // 1,460 × 7 ÷ 365 = 28.00. Costs are 1,460 − 280 = 1,180, or 22.63 a week.
    expect(operatingRunRate(demoStatement)).toEqual({
      inflows: "28.00", operatingOutflows: "22.63", costOfGoodsSold: (Number(demoStatement.costOfGoodsSold) * 7 / 365).toFixed(2),
      operatingExpenses: ((1180 - Number(demoStatement.costOfGoodsSold)) * 7 / 365).toFixed(2),
    });
    for (const field of ["revenue", "costOfGoodsSold", "ebitda"]) expect(operatingRunRate({ ...demoStatement, [field]: null })).toBeNull();
    expect(operatingRunRate({ revenue: 100, costOfGoodsSold: 0, ebitda: 120 })).toBeNull();
    expect(operatingRunRate({ revenue: -1, costOfGoodsSold: 0, ebitda: -5 })).toBeNull();
  });

  it("derives whole working-capital days and leaves an unmeasurable one blank", () => {
    const flows = { revenue: 365, costOfGoodsSold: "273.75", ebitda: 0 };
    expect(workingCapitalDays({ accountsReceivable: 112, inventory: "73.50", accountsPayable: "26.25" }, flows))
      .toEqual({ receivablesDays: 112, inventoryDays: 98, payablesDays: 35 });
    expect(workingCapitalDays({ accountsReceivable: null, inventory: -1, accountsPayable: 5 }, { ...flows, costOfGoodsSold: 0 }))
      .toEqual({ receivablesDays: null, inventoryDays: null, payablesDays: null });
    expect(workingCapitalDays({ accountsReceivable: 1, inventory: 1, accountsPayable: 1 }, { revenue: -5, costOfGoodsSold: null, ebitda: 0 }))
      .toEqual({ receivablesDays: null, inventoryDays: null, payablesDays: null });
  });
});

describe("contractual debt service", () => {
  it("reproduces every repayment in the confirmed demo schedule from the loan ledger", () => {
    expect(debtServiceSchedule(records, starts(13))!.weeks).toEqual(confirmed.map(row => row.debtService));
  });

  it("clears the balance at maturity and pays nothing after it", () => {
    const level = service({ maturityDate: "2026-03-28" });
    expect(paid(level.weeks)).toHaveLength(12);
    expect(add(level.weeks)).toBe(120);
    // A month-end due day moves to the 30th in April. Week 52 closes on 30 March, before the final payment.
    const monthEnd = service({});
    expect(monthEnd.weeks[4]).toBe("10.00");
    expect(paid(monthEnd.weeks)).toHaveLength(11);
    const bullet = service({ principalOutstanding: 60, monthlyRepayment: 5, remainingMonths: 3, maturityDate: "2025-06-15" });
    expect(paid(bullet.weeks)).toEqual(["5.00", "5.00", "50.00"]);
    // The instalments repay this loan before it matures.
    expect(add(service({ principalOutstanding: 15 }).weeks)).toBe(15);
    expect(paid(service({ principalOutstanding: 0, remainingMonths: 0 }).weeks)).toEqual([]);
  });

  it("includes the instalment still due in a month that the close interrupts", () => {
    const row = loan({ remainingMonths: 1, principalOutstanding: 20, maturityDate: "2025-05-20" });
    const result = debtServiceSchedule({ periodEnd: "2025-04-10", loans: [row] }, weekStarts("2025-04-11", 13))!;
    expect(paid(result.weeks)).toEqual(["10.00", "20.00"]);
    const early = debtServiceSchedule({ periodEnd: "2025-04-25", loans: [row] }, weekStarts("2025-04-26", 13))!;
    expect(paid(early.weeks)).toEqual(["20.00"]);
  });

  it("names a matured loan, and needs a dated ledger", () => {
    const old = loan({ id: "old", lenderName: "Lapsed", remainingMonths: 0, maturityDate: "2025-01-31" });
    const result = debtServiceSchedule({ periodEnd: "2025-03-31", loans: [old, loan({})] }, starts(13))!;
    expect(result.matured).toEqual(["Lapsed"]);
    expect(paid(result.weeks)).toHaveLength(3);
    expect(debtServiceSchedule({ periodEnd: null, loans }, starts(4))).toBeNull();
    expect(debtServiceSchedule({ periodEnd: "2025-03-31", loans: null }, starts(4))).toBeNull();
    expect(debtServiceSchedule({ periodEnd: "2025-03-31", loans: [loan({ remainingMonths: null })] }, starts(4))).toBeNull();
    expect(debtServiceSchedule({ periodEnd: "2025-03-31", loans: [] }, starts(4))!.weeks).toEqual(["0.00", "0.00", "0.00", "0.00"]);
    expect(() => weekStarts("2025-02-30", 1)).toThrow();
  });
});

describe("restructured debt service", () => {
  const year = { principalOutstanding: 120, interestRatePct: 12, monthlyRepayment: "10.66", remainingMonths: 12 };

  it("moves relief, interest-only months and a balloon into the weeks they affect", () => {
    const plan = service(year, 104, { moratoriumMonths: 2, interestOnlyMonths: 3, tenureExtensionMonths: 6, balloonPct: 25 });
    const due = paid(plan.weeks);
    // Two months without payment leave 16. Interest of 1% on 120 × 1.01² is 1.22.
    expect(due).toHaveLength(16);
    expect(due.slice(0, 3)).toEqual(["1.22", "1.22", "1.22"]);
    expect(Number(due.at(-1))).toBeCloseTo(Number(due.at(-2)) + 30, 1);
    // Present value of every payment at the monthly rate returns the principal.
    const flows = [0, 0, ...due.map(Number)];
    expect(flows.reduce((sum, value, month) => sum + value / 1.01 ** (month + 1), 0)).toBeCloseTo(120, 1);
  });

  it("uses a level payment for new terms alone and stops at the new maturity", () => {
    const due = paid(service(year, 104, { tenureExtensionMonths: 6 }).weeks);
    expect(due).toHaveLength(18);
    expect(Number(due[0])).toBeCloseTo(120 * 0.01 / (1 - 1.01 ** -18), 2);
    const settled = service(year, 52, { prepayment: 120, feePct: 1 });
    expect(paid(settled.weeks)).toEqual([]);
    // The full prepayment also carries a 1% fee.
    expect(settled.fromCash).toBe(121.2);
    expect(service(year, 13, {}).weeks).toEqual(service(year, 13).weeks);
  });
});

describe("prefill", () => {
  const balances = { accountsReceivable: 200, inventory: 100, accountsPayable: 90 };

  it("fills 13 weeks from the day after the close", () => {
    const result = prefillForecast(records, "18.50", balances)!;
    expect(result.complete).toBe(true);
    expect(result.weeks).toHaveLength(13);
    expect(result.weeks[0]).toEqual({ week: 1, weekStart: "2025-04-01", inflows: "28.00", operatingOutflows: "22.63", debtService: "10.43" });
    expect(result.days.receivablesDays).toBe(50);
  });

  it("leaves a figure blank when its record is missing", () => {
    expect(prefillForecast({ ...records, periodEnd: null }, 1, balances)).toBeNull();
    const partial = prefillForecast({ ...records, statement: { ...demoStatement, revenue: null }, loans: null }, null, balances)!;
    expect(partial).toMatchObject({ complete: false, matured: [], startingCash: null });
    expect(partial.weeks[3]).toEqual({ week: 4, weekStart: "2025-04-22", inflows: null, operatingOutflows: null, debtService: null });
    expect(prefillForecast({ ...records, loans: null }, 1, balances)!.complete).toBe(false);
    expect(prefillForecast(records, 1, { ...balances, inventory: null })!.complete).toBe(false);
  });

  it("tags a figure only when it equals the verified one", () => {
    expect(sourceOf("28.0", "28.00", "historical")).toBe("historical");
    expect(sourceOf("28.01", "28.00", "historical")).toBe("user");
    expect(sourceOf("28", undefined, "contractual")).toBe("user");
  });
});

describe("rolling forecast", () => {
  it("returns the confirmed schedule unchanged and extends it for longer horizons", () => {
    const base = buildForecast(demoSurvival, records, state);
    expect(base.startingCash).toBe(Number(demoSurvival.startingCash));
    expect(base.weeks.map(({ week, weekStart, inflows, operatingOutflows, debtService }) => ({ week, weekStart, inflows, operatingOutflows, debtService })))
      .toEqual(confirmed);
    expect(base.weeks[0]!.sources).toEqual({ inflows: "user", operatingOutflows: "user", debtService: "contractual" });
    expect(base).toMatchObject({ completed: [], oneTime: null, restructured: false, matured: [] });
    for (const horizon of horizons) {
      const { weeks } = buildForecast(demoSurvival, records, { ...state, horizon });
      expect(weeks).toHaveLength(horizon);
      expect(weeks.slice(0, 13).map(row => row.inflows)).toEqual(confirmed.slice(0, horizon).map(row => row.inflows));
      expect(simulateSurvival({ ...demoSurvival, weeklyScheduleJson: weeks }, none).weeks).toHaveLength(horizon);
    }
    const annual = buildForecast(demoSurvival, records, { ...state, horizon: 52 }).weeks;
    expect(annual[13]).toMatchObject({ week: 14, weekStart: "2025-07-01", inflows: "28.00", operatingOutflows: "22.63", debtService: "10.43",
      sources: { inflows: "historical", operatingOutflows: "historical", debtService: "contractual" } });
    // Twelve monthly instalments of 28.60 across the book.
    expect(add(annual.map(row => row.debtService))).toBe(343.2);
  });

  it("repeats the average confirmed week when no statement or ledger is verified", () => {
    const bare = { periodEnd: null, loans: null, statement: { revenue: null, costOfGoodsSold: null, ebitda: null } };
    const row = buildForecast(demoSurvival, bare, { ...state, horizon: 26 }).weeks[20]!;
    expect(Number(row.inflows)).toBeCloseTo(confirmed.reduce((sum, week) => sum + Number(week.inflows), 0) / 13, 2);
    expect(Number(row.debtService)).toBeCloseTo(confirmed.reduce((sum, week) => sum + Number(week.debtService), 0) / 13, 2);
    expect(row.sources).toEqual({ inflows: "user", operatingOutflows: "user", debtService: "user" });
  });

  it("replaces confirmed weeks on prefill and lets an edit override either", () => {
    const edits = { "2025-04-08": { inflows: "40.00" }, "2025-04-15": { operatingOutflows: "5.00" } };
    const { weeks } = buildForecast(demoSurvival, records, { ...state, prefilled: true, edits });
    expect(weeks[0]).toMatchObject({ inflows: "28.00", sources: { inflows: "historical", operatingOutflows: "historical", debtService: "contractual" } });
    expect(weeks[1]).toMatchObject({ inflows: "40.00", operatingOutflows: "22.63", sources: { inflows: "user", operatingOutflows: "historical" } });
    expect(weeks[2]).toMatchObject({ operatingOutflows: "5.00", sources: { operatingOutflows: "user" } });
  });

  it("prefills only what the verified records support and keeps the confirmed figure for the rest", () => {
    const prefilled = { ...state, prefilled: true };
    const noIncome = buildForecast(demoSurvival, { ...records, statement: { revenue: null, costOfGoodsSold: null, ebitda: null } }, prefilled).weeks;
    expect(noIncome[3]).toMatchObject({ inflows: confirmed[3]!.inflows, operatingOutflows: confirmed[3]!.operatingOutflows, sources: { inflows: "user", debtService: "contractual" } });
    const noLedger = buildForecast(demoSurvival, { ...records, loans: null }, prefilled).weeks;
    expect(noLedger[3]).toMatchObject({ inflows: "28.00", debtService: confirmed[3]!.debtService, sources: { inflows: "historical", debtService: "user" } });
  });

  it("rolls on by one week, keeps the old projection and carries actual cash forward", () => {
    const first = buildForecast(demoSurvival, records, state);
    const next = rollForward(state, first, { receipts: "25.00", outflows: "35.00" });
    expect(state.actuals).toEqual([]);
    const rolled = buildForecast(demoSurvival, records, next);
    expect(rolled.weeks).toHaveLength(13);
    expect(rolled.weeks[0]).toMatchObject({ week: 1, weekStart: "2025-04-08", inflows: confirmed[1]!.inflows });
    expect(rolled.weeks[12]).toMatchObject({ week: 13, weekStart: "2025-07-01", inflows: "28.00" });
    // Forecast receipts were 27.40, and outflows 23.10 + 10.43.
    expect(rolled.completed).toEqual([{
      weekStart: "2025-04-01", receipts: "25.00", outflows: "35.00", closingCash: 8.5,
      forecast: { inflows: "27.40", operatingOutflows: "23.10", debtService: "10.43" },
      variance: { forecastReceipts: 27.4, forecastOutflows: 33.53, receipts: -2.4, outflows: 1.47, net: -3.87 },
    }]);
    expect(rolled.startingCash).toBe(8.5);
    const twice = buildForecast(demoSurvival, records, rollForward(next, rolled, { receipts: "30", outflows: "20" }));
    expect(twice.completed).toHaveLength(2);
    expect(twice.startingCash).toBe(18.5);
    expect(() => rollForward(state, first, { receipts: "-1", outflows: "0" })).toThrow(RangeError);
    expect(() => rollForward(state, first, { receipts: "1", outflows: "-1" })).toThrow(RangeError);
  });

  it("ignores actuals recorded against an earlier schedule", () => {
    const stale = { ...state, actuals: [{ weekStart: "2024-04-01", receipts: "1", outflows: "1", forecast: confirmed[0]! }] };
    expect(buildForecast(demoSurvival, records, stale)).toEqual(buildForecast(demoSurvival, records, state));
  });

  it("switches to the restructured plan and charges its one-time cost once", () => {
    const terms = { ...noChange, tenureExtensionMonths: 24, facilities: { [loans[0]!.id]: { ...same, moratoriumMonths: 3, prepayment: 2, feePct: 1 } } };
    const plan = buildForecast(demoSurvival, records, state, terms);
    const fee = Number(loans[0]!.principalOutstanding) * 0.01;
    expect(plan.restructured).toBe(true);
    expect(plan.oneTime).toEqual({ weekStart: "2025-04-01", amount: add([2, fee]) });
    // The first lender pays nothing for three months, so Week 1 holds only the one-time cost.
    expect(Number(plan.weeks[0]!.debtService)).toBeCloseTo(2 + fee, 2);
    expect(plan.weeks[0]!.sources.debtService).toBe("user");
    expect(plan.weeks[4]).toMatchObject({ debtService: "0.00", sources: { debtService: "contractual" } });
    expect(plan.contractualDebtService).toBe(add(confirmed.map(row => row.debtService)));
    expect(Number(plan.debtService)).toBeCloseTo(add(plan.weeks.map(row => row.debtService)), 2);

    const later = { ...state, planWeek: "2025-04-15" };
    expect(buildForecast(demoSurvival, records, later, terms).oneTime?.weekStart).toBe("2025-04-15");
    // Once that week is closed, its actual outflows already include the cost.
    const closed = rollForward(state, plan, { receipts: "27.40", outflows: "40.00" });
    expect(buildForecast(demoSurvival, records, closed, terms).oneTime).toBeNull();
    expect(buildForecast(demoSurvival, records, { ...later, horizon: 4, planWeek: "2025-05-13" }, terms).oneTime).toBeNull();
    expect(buildForecast(demoSurvival, { ...records, loans: null }, state, terms)).toMatchObject({ restructured: false, oneTime: null });
    expect(buildForecast(demoSurvival, records, state, noChange).oneTime).toBeNull();
  });

  it("measures variance against operating outflows and debt service together", () => {
    expect(weekVariance({ inflows: "10", operatingOutflows: "6", debtService: "3" }, { receipts: 12, outflows: 8 }))
      .toEqual({ forecastReceipts: 10, forecastOutflows: 9, receipts: 2, outflows: -1, net: 3 });
  });
});

it("adds one-time plan cash to a week without stressing it", () => {
  const weeks = confirmed.slice(0, 4).map((row, index) => index === 1 ? { ...row, planInflows: "50", planOutflows: "20" } : row);
  const plain = simulateSurvival({ ...demoSurvival, weeklyScheduleJson: confirmed.slice(0, 4) }, { ...none, revenueDropPct: 100, arDelayDays: 91 });
  const planned = simulateSurvival({ ...demoSurvival, weeklyScheduleJson: weeks }, { ...none, revenueDropPct: 100, arDelayDays: 91 });
  expect(planned.adjustedEndingCash - plain.adjustedEndingCash).toBeCloseTo(30, 6);
  expect(planned.adjustedWeeks[1]).toMatchObject({ inflow: 50, outflow: add([Number(confirmed[1]!.operatingOutflows), 20]) });
  expect(() => simulateSurvival({ ...demoSurvival, weeklyScheduleJson: confirmed.slice(0, 5) }, none)).toThrow("Expected a 4, 13, 26 or 52-week schedule");
});
