import { describe, expect, it } from "vitest";
import { validateDatabase } from "@/db/local-schema";
import { simulateDebt } from "@/engine/debt";
import { gensolDemo } from "@/fixtures/gensol";
import { baselineOverlay, computeSandbox } from "../compute";
import { parseOverlay, storageKey } from "../overlay";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "../presets";
import { presetIds } from "../types";

function allFinite(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (value && typeof value === "object") return Object.values(value).every(allFinite);
  return true;
}

const cases = [
  { id: "sample-ev", grade: "F", dayZero: 9, debt: 1300, breaches: 3, unlock: 100, exits: 109.5, afterDebt: 1190.5 },
  { id: "kova-consumer", grade: "D", dayZero: 10, debt: 220, breaches: 2, unlock: 43.75, exits: 45, afterDebt: 175 },
  { id: "verve-precision", grade: "C", dayZero: 11, debt: 600, breaches: 2, unlock: 26, exits: 285, afterDebt: 315 },
] as const;

describe.each(cases)("Sandbox preset $id", ({ id, grade, dayZero, debt, breaches, unlock, exits, afterDebt }) => {
  const preset = SANDBOX_PRESETS[id];
  const plan = SOLVED_OVERLAYS[id];

  it("uses a complete, verified profile with immutable rows and valid company and loan references", () => {
    const { company, survivalProfile, ...rows } = preset;
    const db = {
      ...rows, companies: [company], survivalProfiles: [survivalProfile],
      uploadedDocuments: [], scenarios: [], auditLogs: [],
    };
    expect(validateDatabase(db)).toStrictEqual(db);
    expect(company.isDemo).toBe(true);
    expect(rows.financialStatements).toHaveLength(3);
    expect([...rows.financialStatements, ...rows.loans, ...rows.projects].every(r => r.isVerified)).toBe(true);
    expect(survivalProfile.startingCash).toBe(rows.financialStatements.find(s => s.statementType === "balance_sheet")?.cashAndEquivalents);
    expect(Object.isFrozen(rows.projects[0])).toBe(true);
    expect(Object.isFrozen(survivalProfile.weeklyScheduleJson[0])).toBe(true);
    expect(Object.isFrozen(plan.projectDecisions)).toBe(true);
    if (id === "sample-ev") expect(db).toStrictEqual(gensolDemo);
  });

  it("starts with three unmet objectives and finite ratios, flags, survival, capital and debt outputs", () => {
    const result = computeSandbox(preset);
    expect(allFinite(result)).toBe(true);
    expect(result.scorecard.distressGrade).toBe(grade);
    expect(result.flags.length).toBeGreaterThan(0);
    expect(result.survival.adjustedWeeks).toHaveLength(13);
    expect(result.adjustedDayZeroWeek).toBe(dayZero);
    expect(result.debt.before).toMatchObject({ totalDebt: debt, breachedCovenants: breaches });
    expect(result.debt.after).toEqual(result.debt.before);
    expect(result.portfolio.freedCashFromExits).toBe(0);
    expect(result.objectives).toEqual({ survive: false, capital: false, covenants: false });
    expect(result.completed).toBe(0);
    expect(result.isSolved).toBe(false);
  });

  it("solves all three objectives without modifying the baseline or counting any proceeds twice", () => {
    expect(parseOverlay(id, plan)).toStrictEqual(plan);
    const before = computeSandbox(preset);
    const solved = computeSandbox(preset, plan);
    expect(allFinite(solved)).toBe(true);
    expect(solved.adjustedDayZeroWeek).toBeNull();
    expect(solved.survival.adjustedWeeks.every(w => w.endingCash >= 0)).toBe(true);
    expect(solved.survival.workingCapitalUnlocked).toBe(unlock);
    const required = before.portfolio.projects.filter(p => p.verdict === "exit");
    expect(required.length).toBeGreaterThan(0);
    expect(solved.portfolio.projects.filter(p => p.decision === "exit").map(p => p.id))
      .toEqual(required.map(p => p.id));
    expect(solved.portfolio.freedCashFromExits).toBe(exits);
    expect(solved.debt.appliedPaydown).toBe(exits);
    expect(solved.debt.after.totalDebt).toBe(afterDebt);
    expect(solved.debt.covenants.filter(c => c.cured)).toHaveLength(breaches);
    expect(solved.debt.covenants.every(c => c.afterStatus === "pass")).toBe(true);
    expect(solved.afterBreachedCovenants).toBe(0);
    expect(solved.scorecard.ratios.dscr).toBe(solved.debt.after.dscr);
    expect(solved.objectives).toEqual({ survive: true, capital: true, covenants: true });
    expect(solved.completed).toBe(3);
    expect(solved.isSolved).toBe(true);
    expect(computeSandbox(preset)).toStrictEqual(before);
  });

  it("keeps each objective live when the user undoes an individual intervention", () => {
    const initial = baselineOverlay();
    const noUnlock = computeSandbox(preset, { ...plan, survivalControls: initial.survivalControls });
    expect(noUnlock.objectives).toEqual({ survive: false, capital: true, covenants: true });
    const noPaydown = computeSandbox(preset, { ...plan, debtControls: { ...plan.debtControls, applyFreedCash: false } });
    expect(noPaydown.objectives).toEqual({ survive: true, capital: true, covenants: false });
    expect(noPaydown.debt.appliedPaydown).toBe(0);
    const noExit = computeSandbox(preset, { ...plan, projectDecisions: {} });
    expect(noExit.objectives).toEqual({ survive: true, capital: false, covenants: false });
    expect(noExit.debt.after).toEqual(noPaydown.debt.after);
  });
});

describe("Crisis archetypes", () => {
  it("keeps the sample's reported current ratio until a full year of principal is refinanced", () => {
    const preset = SANDBOX_PRESETS["sample-ev"];
    const plan = SOLVED_OVERLAYS["sample-ev"];
    const baseline = computeSandbox(preset);
    expect(baseline.scorecard.ratios).toMatchObject({ currentRatio: 0.88, dscr: 0.6556 });
    expect(baseline.portfolio.underperformingCount).toBe(3);
    expect(baseline.base.loans).toHaveLength(4);
    const run = (months: number) => computeSandbox(preset, {
      ...plan, debtControls: { ...plan.debtControls, tenureExtensionMonths: months },
    });
    expect(run(11).debt.after.currentRatio).toBe(0.88);
    const extended = run(12);
    expect(extended.refinancedPrincipal).toBe(104);
    expect(extended.debt.after.currentRatio).toBe(1.0645);
    expect(extended.scorecard.ratios.currentRatio).toBe(extended.debt.after.currentRatio);
    expect(extended.debt.covenants.find(c => c.metric === "CURRENT_RATIO")?.cured).toBe(true);
    // A non-sandbox ledger does not assume a maturity split, even for the same offer.
    const { loans, covenants, statement } = baseline.base;
    const ordinary = simulateDebt(loans, covenants, statement, {
      ...plan.debtControls, principalPaydownFromCash: 109.5,
    });
    expect(ordinary.after.currentRatio).toBe(0.88);
  });

  it("reveals Kova's trapped working capital despite a positive operating result", () => {
    const preset = SANDBOX_PRESETS["kova-consumer"];
    expect(preset.survivalProfile).toMatchObject({ receivablesDays: 112, inventoryDays: 98, payablesDays: 35 });
    const result = computeSandbox(preset, SOLVED_OVERLAYS["kova-consumer"]);
    expect(result.scorecard.ratios.netMarginPct).toBe(6.4);
    expect(result.survival.unlockBreakdown).toEqual({ receivables: 28, inventory: 10.5, payables: 5.25 });
  });

  it("lets Verve exit two deeply underwater plants and cure debt without repricing", () => {
    const result = computeSandbox(SANDBOX_PRESETS["verve-precision"], SOLVED_OVERLAYS["verve-precision"]);
    const plants = result.portfolio.projects.filter(p => p.name.endsWith("Plant"));
    expect(plants).toHaveLength(2);
    for (const plant of plants) {
      expect(plant.npv).toBeLessThan(-90);
      expect(plant.verdict).toBe("exit");
      expect(plant.liquidationValue).toBeGreaterThan(100);
    }
    expect(result.overlay.debtControls).toEqual({ rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: true });
    expect(result.debt.allocations.map(a => a.principalPaydown)).toEqual([100, 185, 0]);
  });
});

describe("Browser overlay validation", () => {
  it("rejects cross-company decisions, forged fields and malformed controls", () => {
    for (const id of presetIds) {
      expect(storageKey(id)).toBe("parity:sandbox:v1:" + id);
      const plan = SOLVED_OVERLAYS[id];
      for (const other of presetIds) {
        if (id !== other) expect(parseOverlay(id, SOLVED_OVERLAYS[other])).toBeNull();
      }
      const control = plan.survivalControls;
      for (const value of [
        null, {}, [], { ...plan, isSolved: true }, { ...plan, missionDismissed: "false" },
        { ...plan, projectDecisions: { [SANDBOX_PRESETS[id].projects[0]!.id]: "sell" } },
        { ...plan, debtControls: { ...plan.debtControls, rateReductionBps: 601 } },
        { ...plan, debtControls: { ...plan.debtControls, tenureExtensionMonths: 0.5 } },
        { ...plan, survivalControls: { ...control, arDelayDays: -1 } },
        { ...plan, survivalControls: { ...control, inventoryCutDays: SANDBOX_PRESETS[id].survivalProfile.inventoryDays + 1 } },
        { ...plan, survivalControls: { ...control, arTightenDays: SANDBOX_PRESETS[id].survivalProfile.receivablesDays + 1 } },
      ]) expect(parseOverlay(id, value)).toBeNull();
    }
  });

  it("preserves valid saved scenarios and rejects duplicate IDs or invalid controls", () => {
    const id = "sample-ev";
    const plan = SOLVED_OVERLAYS[id];
    const row = {
      id: "f3d38b27-159d-49fa-9aab-eb61ad2e04e2", createdAt: "2026-12-31T00:00:00.000Z",
      name: "Refinancing offer", controls: plan.debtControls,
    };
    const saved = { ...plan, savedScenarios: [row], missionDismissed: true };
    expect(parseOverlay(id, JSON.parse(JSON.stringify(saved)))).toStrictEqual(saved);
    expect(parseOverlay(id, { ...plan, savedScenarios: [row, { ...row, name: "Repeated ID" }] })).toBeNull();
    expect(parseOverlay(id, { ...plan, savedScenarios: [{ ...row, name: "  " }] })).toBeNull();
    expect(parseOverlay(id, { ...plan, savedScenarios: [{ ...row, controls: { ...row.controls, rateReductionBps: -1 } }] })).toBeNull();
  });
});
