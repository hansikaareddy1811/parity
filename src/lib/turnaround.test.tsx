import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CashConflict } from "@/components/pilot/CashConflict";
import { rollForward } from "@/engine/forecast";
import { baselineOverlay, computeSandbox, sandboxTurnaround } from "@/sandbox/compute";
import { parseOverlay } from "@/sandbox/overlay";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { presetIds, type SandboxOverlayState } from "@/sandbox/types";
import { currentOutlook, forecastRecords, outlook, sharedHorizon } from "./outlook";
import { conflictText } from "./plan-copy";
import { defaultForecast, emptyPlan, emptyTurnaround, noTerms, savedTurnaround } from "./planning";
import { readSavedTerms } from "./turnaround";

const preset = SANDBOX_PRESETS["sample-ev"];
const start = "2025-04-01";
const run = (change: Partial<SandboxOverlayState> = {}) => computeSandbox(preset, { ...baselineOverlay(), ...change });
const facility = preset.loans[0]!.id;
const debtControls = (prepayment: string, feePct = 0) => ({ ...baselineOverlay().debtControls, facilities: { [facility]: { ...noTerms, prepayment, feePct } } });
const proposal = {
  id: "5d1f0c42-7a3e-4b18-9c60-000000000001", name: "Depot", initialCapex: "9.00", workingCapital: "0", terminalValue: "0", cashFlows: ["6", "6", "6"],
  rampUpYears: 0, discountRatePct: null, taxRatePct: 0, depreciationRatePct: 0, riskScore: 3, strategicImportance: 5,
};

it("leaves every demo figure unchanged until a visitor changes the forecast", () => {
  for (const id of presetIds) {
    const computed = computeSandbox(SANDBOX_PRESETS[id]);
    expect(computed.profile).toMatchObject({
      startingCash: computed.base.survival.startingCash,
      weeklyScheduleJson: computed.base.survival.weeklyScheduleJson.map(({ weekStart, inflows, operatingOutflows, debtService }) => ({ weekStart, inflows, operatingOutflows, debtService })),
    });
    const view = sandboxTurnaround(computed);
    expect(view).toMatchObject({ hasPlan: false, terms: null, horizon: 13, allocation: { status: "clear", shortfall: 0 } });
    expect(view.combined).toEqual(view.baseline);
  }
});

it("reports a better combined result for each solved demo without spending cash twice", () => {
  for (const id of presetIds) {
    const view = sandboxTurnaround(computeSandbox(SANDBOX_PRESETS[id], SOLVED_OVERLAYS[id]));
    expect(view.hasPlan).toBe(true);
    expect(view.changes).toMatchObject({ grade: "better", shortfallWeek: "better", closingCash: "better", totalDebt: "better", breachedCovenants: "better" });
    expect(view.combined.shortfallWeek).toBeNull();
    // The pool adds up line by line, and exit proceeds that repay loans never reappear as company cash.
    const total = view.allocation.entries.reduce((sum, row) => sum + Number(row.amount), 0);
    expect(total).toBeCloseTo(Number(view.allocation.closing), 2);
    expect(view.allocation.status).toBe("clear");
  }
});

it("moves restructured repayments into the weekly outflows only when that basis is selected", () => {
  const { debtControls } = SOLVED_OVERLAYS["sample-ev"];
  const contractual = run({ debtControls, projectDecisions: SOLVED_OVERLAYS["sample-ev"].projectDecisions });
  const restructured = run({
    debtControls, projectDecisions: SOLVED_OVERLAYS["sample-ev"].projectDecisions, forecast: { ...defaultForecast, debtBasis: "restructured", planWeek: start },
  });
  expect(contractual.survival.dayZeroWeek).toBe(9);
  expect(contractual.forecast.restructured).toBe(false);
  expect(restructured.forecast.restructured).toBe(true);
  expect(restructured.forecast.contractualDebtService).toBe(contractual.forecast.debtService);
  expect(Number(restructured.forecast.debtService)).toBeLessThan(Number(contractual.forecast.debtService));
  expect(restructured.survival.dayZeroWeek).toBeNull();
  // The basis changes the 02 SURVIVAL view. The combined plan pays the new terms either way.
  expect(sandboxTurnaround(restructured).combined).toEqual(sandboxTurnaround(contractual).combined);
});

it("charges prepayments and fees in the first open week when weeks are already closed", () => {
  const actuals = rollForward(defaultForecast, run().forecast, { receipts: "27.40", outflows: "33.53" }).actuals;
  const plain = sandboxTurnaround(run({ forecast: { ...defaultForecast, actuals } }));
  const paid = sandboxTurnaround(run({ forecast: { ...defaultForecast, actuals }, debtControls: debtControls("5.00", 1) }));
  const [first] = paid.combinedCash!.adjustedWeeks;
  // 5.00 repaid early plus 1% of it, on top of a lower instalment for that lender.
  expect(first!.debtService).toBeGreaterThan(plain.combinedCash!.adjustedWeeks[0]!.debtService + 4);
  expect(paid.allocation).toMatchObject({ debtClaims: 5.05, closing: 13.45 });
});

it("shows the exact shortfall when Debt Lab and Capital claim the same cash", () => {
  const capitalPlan = { ...emptyPlan, budget: "10", minimumCashReserve: "4", proposals: [proposal] };
  const clear = sandboxTurnaround(run({ capitalPlan })).allocation;
  expect(clear.status).toBe("clear");
  expect(renderToStaticMarkup(<CashConflict allocation={clear} />)).toBe("");
  const over = sandboxTurnaround(run({ capitalPlan, debtControls: debtControls("12.00") })).allocation;
  expect(over).toMatchObject({ status: "overdrawn", closing: -2.5, shortfall: 6.5 });
  const banner = renderToStaticMarkup(<CashConflict allocation={over} current="/capital" />);
  expect(banner).toContain('role="alert"');
  expect(banner).toContain("Cash Allocation Conflict");
  expect(banner).toContain("₹6.50");
  expect(banner).toContain('href="/debt"');
  expect(banner).not.toContain('href="/capital"');
  const low = sandboxTurnaround(run({ capitalPlan: { ...capitalPlan, minimumCashReserve: "10" }, debtControls: debtControls("1.00") })).allocation;
  // 18.50 − 1.00 − 9.00 leaves 8.50 against a reserve of 10.00.
  expect(low).toMatchObject({ status: "below_reserve", closing: 8.5, shortfall: 1.5 });
});

it("keeps other modules on at least 13 weeks while 02 SURVIVAL can look at four", () => {
  expect([4, 13, 26, 52].map(horizon => sharedHorizon(horizon as 4))).toEqual([13, 13, 26, 52]);
  const { base } = run();
  const plan = { ...defaultForecast, horizon: 4 as const };
  expect(outlook(base, plan)!.forecast.weeks).toHaveLength(4);
  expect(currentOutlook(base, plan)!.weeklyScheduleJson).toHaveLength(13);
  expect(outlook({ ...base, survival: null }, plan)).toBeNull();
  expect(forecastRecords({ ...base, readiness: { ...base.readiness, loanLedger: "missing" } }).loans).toBeNull();
});

it("drops weekly edits and actual cash that belong to an earlier schedule, and limits releases to current days", () => {
  const plan = {
    ...emptyTurnaround, scheduleStart: "2024-04-01", horizon: 26, debtBasis: "restructured", scenarioId: facility, edits: { "2024-04-01": { inflows: "3" } },
    controls: { ...emptyTurnaround.controls, arTightenDays: 400, inventoryCutDays: 10, apStretchDays: 30 },
  };
  const rows = [{ assumptionsJson: { kind: "turnaround_plan", revision: 4, plan } }];
  const schedule = { weeklyScheduleJson: [{ weekStart: start }], receivablesDays: 60, inventoryDays: 45 };
  expect(savedTurnaround(rows, { schedule, workingCapital: true })).toEqual({ revision: 4, plan: {
    ...emptyTurnaround, scheduleStart: start, horizon: 26, debtBasis: "restructured", scenarioId: facility,
    controls: { ...emptyTurnaround.controls, arTightenDays: 60, inventoryCutDays: 10, apStretchDays: 30 },
  } });
  expect(savedTurnaround(rows, { schedule, workingCapital: false }).plan.controls).toEqual(emptyTurnaround.controls);
  expect(savedTurnaround(rows, { schedule: { ...schedule, weeklyScheduleJson: [{ weekStart: "2024-04-01" }] }, workingCapital: true }).plan.edits).toEqual(plan.edits);
  expect(savedTurnaround([{ assumptionsJson: { kind: "turnaround_plan", revision: 2, plan: { horizon: 7 } } }], { schedule: null, workingCapital: false }))
    .toEqual({ revision: 2, plan: emptyTurnaround });
});

it("never applies saved terms for a missing lender or an undated loan", () => {
  const { loans } = run().base;
  const saved = { rateReductionBps: 100, tenureExtensionMonths: 0, applyFreedCash: true, loanId: facility, facilities: {} };
  expect(readSavedTerms(saved, loans, 40)).toMatchObject({ state: "ready", terms: { loanId: facility, principalPaydownFromCash: 40 } });
  expect(readSavedTerms({ ...saved, loanId: preset.projects[0]!.id }, loans, 40)).toEqual({ state: "orphaned", terms: null });
  expect(readSavedTerms(saved, loans.map(loan => ({ ...loan, remainingMonths: null })), 40)).toEqual({ state: "undated", terms: null });
});

it("accepts a stored demo forecast and rejects a malformed one", () => {
  const forecast = { ...defaultForecast, horizon: 52 as const, edits: { [start]: { inflows: "10.00" } } };
  const overlay = { ...baselineOverlay(), forecast };
  expect(parseOverlay("sample-ev", overlay)).toEqual(overlay);
  for (const wrong of [{ horizon: 14 }, { debtBasis: "none" }, { edits: { "1 April": {} } }, { edits: { [start]: { inflows: "1.234" } } }, { planWeek: "2025-02-30" }]) {
    expect(parseOverlay("sample-ev", { ...overlay, forecast: { ...forecast, ...wrong } })).toBeNull();
  }
  expect(conflictText(sandboxTurnaround(run({ forecast })).allocation)).toBeNull();
});
