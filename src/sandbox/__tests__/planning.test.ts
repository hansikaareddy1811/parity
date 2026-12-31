import { describe, expect, it } from "vitest";
import { planAllocation, recommendProjects } from "@/engine/allocation";
import { capitalPlan, emptyPlan, noTerms, planLimits } from "@/lib/planning";
import { baselineOverlay, computeSandbox, sandboxPosition } from "../compute";
import { parseOverlay } from "../overlay";
import { SOLVED_OVERLAYS } from "../presets";
import { sampleProposals } from "../proposals";
import { demoYears, presetIds } from "../types";
import { presetForYear } from "../years";

const cases = presetIds.flatMap(id => demoYears.map(year => ({ id, year })));

describe.each(cases)("Capital planning for $id in $year", ({ id, year }) => {
  const preset = presetForYear(id, year);

  it("recommends the same exits as the mission, before and after the turnaround", () => {
    for (const overlay of [baselineOverlay(), SOLVED_OVERLAYS[id]]) {
      const computed = computeSandbox(preset, overlay);
      const { recommendations } = recommendProjects(computed.workspace.projects, planLimits(emptyPlan), sandboxPosition(computed));
      const exits = recommendations.filter(row => row.action === "exit").map(row => row.projectId);
      expect(exits).toEqual(computed.portfolio.projects.filter(row => row.verdict === "exit").map(row => row.id));
    }
  });

  it("approves some samples and defers others within the demo's own cash", () => {
    const position = sandboxPosition(computeSandbox(preset));
    const plan = planAllocation(sampleProposals, planLimits(emptyPlan), position);
    expect(plan.binding).toBe("reserve");
    expect(Number(plan.capitalDeployed)).toBeLessThanOrEqual(Number(position.cash));
    expect(plan.decisions.some(row => row.action === "approve")).toBe(true);
    expect(plan.decisions.find(row => row.proposal.riskScore === 9)?.reasons).toContain("risk");
  });

  it("counts cash agreed for prepayments once", () => {
    const [loan] = preset.loans;
    const terms = { ...noTerms, prepayment: "2.00", feePct: 1 };
    const computed = computeSandbox(preset, { ...baselineOverlay(), debtControls: { ...baselineOverlay().debtControls, facilities: { [loan!.id]: terms } } });
    expect(computed.debt.after.totalDebt).toBe(Number(computed.debt.before.totalDebt) - 2);
    const { cash, loans } = sandboxPosition(computed);
    expect(Number(cash)).toBeCloseTo(Number(computed.base.closingCash) - 2.02, 2);
    expect(loans).toHaveLength(preset.loans.length);
  });
});

it("stores valid samples and accepts a plan or lender terms only for this demo's records", () => {
  expect(capitalPlan.parse({ ...emptyPlan, proposals: sampleProposals }).proposals).toHaveLength(sampleProposals.length);
  const preset = presetForYear("sample-ev", "FY25");
  const base = baselineOverlay();
  const project = preset.projects[0]!.id;
  const loan = preset.loans[0]!.id;
  const overlay = {
    ...base, capitalPlan: { ...emptyPlan, proposals: [...sampleProposals], exits: { [project]: { costPct: 5, months: 6 } } },
    debtControls: { ...base.debtControls, facilities: { [loan]: noTerms } },
  };
  expect(parseOverlay("sample-ev", overlay)).toEqual(overlay);
  // Storage written before v1.5 has neither key.
  expect(parseOverlay("sample-ev", base)).toEqual(base);
  expect(parseOverlay("kova-consumer", { ...base, capitalPlan: overlay.capitalPlan })).toBeNull();
  expect(parseOverlay("kova-consumer", { ...base, debtControls: overlay.debtControls })).toBeNull();
  expect(parseOverlay("sample-ev", { ...base, capitalPlan: { ...emptyPlan, budget: "1e9" } })).toBeNull();
});
