import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { dec, Decimal } from "@/engine/utils";
import { baselineOverlay, computeSandbox, prepareSandbox } from "../compute";
import { parseOverlay } from "../overlay";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "../presets";
import { presetIds, type ComputedSandboxState } from "../types";

function checkMission(result: ComputedSandboxState, capital: boolean, context: string) {
  const firstNegative = result.survival.adjustedWeeks.find(row => row.endingCash < 0);
  const breaches = result.debt.covenants.filter(row => row.afterStatus === "breach").length;
  assert.equal(result.adjustedDayZeroWeek, firstNegative?.week ?? null, context);
  assert.equal(result.afterBreachedCovenants, breaches, context);
  assert.equal(result.debt.after.breachedCovenants, breaches, context);
  assert.equal(result.flags.some(flag => flag.id === "underperforming-capital"), !capital, context);
  const objectives = { survive: !firstNegative, capital, covenants: breaches === 0 };
  assert.deepEqual(result.objectives, objectives, context);
  assert.equal(result.completed, Object.values(objectives).filter(Boolean).length, context);
  assert.equal(result.isSolved, Object.values(objectives).every(Boolean), context);
}

describe.each(presetIds)("%s sandbox regression", id => {
  const preset = SANDBOX_PRESETS[id];
  const plan = SOLVED_OVERLAYS[id];
  const baseline = computeSandbox(preset);
  const solved = computeSandbox(preset, plan);

  it("conserves proceeds for every project decision vector with paydown disabled and enabled", () => {
    const choices = ["continue", "review", "exit"] as const;
    const required = baseline.portfolio.projects.filter(row => row.verdict === "exit");
    for (let vector = 0; vector < choices.length ** preset.projects.length; vector++) {
      const { projectDecisions } = baselineOverlay();
      let proceeds = dec(0);
      // Each digit in base three selects one project's decision.
      preset.projects.forEach((project, index) => {
        const choice = choices[Math.floor(vector / choices.length ** index) % choices.length]!;
        projectDecisions[project.id] = choice;
        if (choice === "exit") proceeds = proceeds.plus(project.liquidationValue);
      });
      const prepared = prepareSandbox(preset, projectDecisions);
      const capital = required.every(row => projectDecisions[row.id] === "exit");
      for (const applyFreedCash of [false, true]) {
        const debtControls = { ...plan.debtControls, applyFreedCash };
        const overlay = { ...plan, projectDecisions, debtControls };
        const result = computeSandbox(preset, overlay, prepared);
        const context = JSON.stringify({ vector, applyFreedCash });
        const { debt, portfolio } = result;
        checkMission(result, capital, context);
        for (const project of portfolio.projects) {
          assert.equal(project.decision, projectDecisions[project.id], context);
        }
        assert(dec(portfolio.freedCashFromExits).eq(proceeds), context);
        const available = applyFreedCash ? proceeds : dec(0);
        assert(dec(debt.appliedPaydown).plus(debt.unappliedCash).eq(available), context);
        assert(dec(debt.before.totalDebt).minus(debt.after.totalDebt).eq(debt.appliedPaydown), context);
        let remaining = available;
        let previousRate = Infinity;
        for (const loan of debt.allocations) {
          assert(loan.beforeRatePct <= previousRate, context);
          previousRate = loan.beforeRatePct;
          const paid = Decimal.min(remaining, loan.beforePrincipal);
          assert(paid.eq(loan.principalPaydown), context);
          assert(paid.plus(loan.afterPrincipal).eq(loan.beforePrincipal), context);
          remaining = remaining.minus(paid);
        }
        assert(remaining.eq(debt.unappliedCash), context);
        assert.deepEqual(result.survival, solved.survival, context);
      }
    }
    assert.deepEqual(computeSandbox(preset), baseline);
  }, 30_000);

  it("keeps Radar, covenants and mission status aligned for all debt slider positions", () => {
    const prepared = prepareSandbox(preset, plan.projectDecisions);
    const due = { "sample-ev": 104, "kova-consumer": 38.16, "verve-precision": 59.68 }[id];
    const previousByTerm = new Map<number, Decimal>();
    for (let cut = 0; cut <= 600; cut += 25) {
      let previousByRate: Decimal | undefined;
      for (let months = 0; months <= 60; months++) {
        const debtControls = { rateReductionBps: cut, tenureExtensionMonths: months, applyFreedCash: true };
        const result = computeSandbox(preset, { ...plan, debtControls }, prepared);
        const { debt, scorecard, refinancedPrincipal } = result;
        const context = JSON.stringify(debtControls);
        checkMission(result, true, context);
        assert.deepEqual(debt.before, baseline.debt.before, context);
        assert.equal(debt.after.totalDebt, solved.debt.after.totalDebt, context);
        assert.equal(refinancedPrincipal, months >= 12 ? due : 0, context);
        assert(dec(scorecard.ratios.workingCapital).minus(baseline.scorecard.ratios.workingCapital)
          .eq(refinancedPrincipal), context);
        for (const key of ["dscr", "currentRatio", "debtToEquity", "interestCoverage"] as const) {
          assert(Number.isFinite(scorecard.ratios[key]), context);
          assert.equal(scorecard.ratios[key], debt.after[key], context);
        }
        for (const row of debt.covenants) {
          const key = {
            DSCR: "dscr", CURRENT_RATIO: "currentRatio",
            DEBT_TO_EQUITY: "debtToEquity", INTEREST_COVERAGE: "interestCoverage",
          } as const;
          assert.equal(row.afterValue, scorecard.ratios[key[row.metric]], context);
          assert.equal(row.cured, row.beforeStatus === "breach" && row.afterStatus === "pass", context);
        }
        // At zero cut and extension, unchanged loans retain reported payments.
        if (cut === 0 && months === 0) continue;
        const payment = dec(debt.after.monthlyDebtService);
        const priorCut = previousByTerm.get(months);
        assert(payment.gt(0), context);
        if (priorCut) assert(payment.lte(priorCut), context);
        if (previousByRate) assert(payment.lte(previousByRate), context);
        previousByRate = payment;
        previousByTerm.set(months, payment);
      }
    }
  }, 30_000);

  it("replays all survival control corners consistently with and without restructuring", () => {
    const { receivablesDays, inventoryDays } = preset.survivalProfile;
    for (let mask = 0; mask < 32; mask++) {
      const survivalControls = {
        revenueDropPct: mask & 1 ? 100 : 0, arDelayDays: mask & 2 ? 91 : 0,
        arTightenDays: mask & 4 ? receivablesDays : 0, inventoryCutDays: mask & 8 ? inventoryDays : 0,
        apStretchDays: mask & 16 ? 90 : 0,
      };
      const context = JSON.stringify(survivalControls);
      const restored = parseOverlay(id, JSON.parse(JSON.stringify({ ...plan, survivalControls })));
      assert(restored, context);
      const restructured = computeSandbox(preset, restored);
      const stressed = computeSandbox(preset, { ...baselineOverlay(), survivalControls });
      checkMission(restructured, true, context);
      checkMission(stressed, false, context);
      assert.deepEqual(stressed.debt, baseline.debt, context);
      assert.deepEqual(restructured.debt, solved.debt, context);
      assert.deepEqual(stressed.survival, restructured.survival, context);
      const { adjustedWeeks, workingCapitalUnlocked, deferredInflow, adjustedEndingCash } = stressed.survival;
      assert.equal(adjustedWeeks.length, 13, context);
      // Independent full-release amounts for each preset's annual revenue and cost basis.
      const maximum = {
        "sample-ev": { receivables: 368, inventory: 162.5, payables: 225 },
        "kova-consumer": { receivables: 112, inventory: 73.5, payables: 67.5 },
        "verve-precision": { receivables: 165, inventory: 126, payables: 180 },
      }[id];
      const expected = {
        receivables: survivalControls.arTightenDays ? maximum.receivables : 0,
        inventory: survivalControls.inventoryCutDays ? maximum.inventory : 0,
        payables: survivalControls.apStretchDays ? maximum.payables : 0,
      };
      assert.deepEqual(stressed.survival.unlockBreakdown, expected, context);
      assert(Decimal.sum(...Object.values(expected)).eq(workingCapitalUnlocked), context);
      let cash = dec(preset.survivalProfile.startingCash);
      let deferred = dec(0);
      for (const [index, week] of adjustedWeeks.entries()) {
        const source = baseline.survival.weeks[index]!;
        let received = survivalControls.revenueDropPct ? dec(0) : dec(source.inflow);
        if (survivalControls.arDelayDays) {
          deferred = deferred.plus(received);
          received = dec(0);
        }
        if (index === 0) received = received.plus(workingCapitalUnlocked);
        assert(received.eq(week.inflow), context);
        cash = cash.plus(received).minus(source.outflow).minus(source.debtService);
        assert(cash.eq(week.endingCash), context);
      }
      assert(deferred.eq(deferredInflow), context);
      assert(cash.eq(adjustedEndingCash), context);
    }
  }, 15_000);
});
