import { describe, expect, it } from "vitest";
import { debtPriority, planAllocation, recommendProjects, type AllocationLimits, type CompanyPosition } from "../allocation";
import type { ProjectDTO } from "../capital";
import { evaluateProposal, type ProposalDTO } from "../investment";

const proposal = (id: string, capex: number, annual: number, change: Partial<ProposalDTO> = {}): ProposalDTO => ({
  id, name: id, initialCapex: capex, cashFlows: Array(5).fill(annual), riskScore: 4, strategicImportance: 5, ...change,
});
const limits: AllocationLimits = { budget: 100, minimumCashReserve: 20, maxRiskScore: 7, waccPct: 10 };
const loans = [
  { lenderName: "North", principalOutstanding: 50, interestRatePct: 11 },
  { lenderName: "West", principalOutstanding: 40, interestRatePct: 16 },
  { lenderName: "Repaid", principalOutstanding: 0, interestRatePct: 24 },
];
const healthy: CompanyPosition = { cash: 150, loans, dscr: 1.8, breachedCovenants: 0 };
const approved = (plan: ReturnType<typeof planAllocation>) =>
  plan.decisions.filter(row => row.action === "approve").map(row => row.proposal.id);
const reasons = (plan: ReturnType<typeof planAllocation>) => Object.fromEntries(plan.decisions.map(row => [row.proposal.id, row.reasons]));

describe("budget-constrained allocation", () => {
  it("chooses the combination with the highest NPV rather than the best single project", () => {
    // One large project has the highest NPV, but two smaller ones together beat it.
    const rows = [proposal("large", 90, 33), proposal("east", 50, 20), proposal("south", 50, 21)];
    const plan = planAllocation(rows, limits, healthy);
    expect(approved(plan)).toEqual(["east", "south"]);
    expect(reasons(plan)).toEqual({ large: ["displaced"], east: ["selected"], south: ["selected"] });
    const npv = rows.slice(1).reduce((sum, row) => sum + evaluateProposal(row, 10).npv, 0);
    expect(plan.portfolioNpv).toBeCloseTo(npv, 1);
    expect(plan).toMatchObject({
      spendable: 100, binding: "budget", capexDeployed: 100, workingCapitalDeployed: 0, capitalDeployed: 100,
      remainingBudget: 0, remainingCash: 50, weightedRisk: 4, combinations: 8, feasible: 5, committedCash: 0,
    });
    expect(planAllocation(rows, limits, healthy)).toEqual(plan);
  });

  it("agrees with an exhaustive check of every subset", () => {
    const rows = [[31, 11], [27, 10], [44, 14], [18, 6], [12, 5], [39, 12]].map(([capex, annual], i) => proposal("p" + i, capex!, annual!));
    const valued = rows.map(row => evaluateProposal(row, 10));
    for (const budget of [0, 12, 40, 75, 118, 200]) {
      let best = 0;
      for (let mask = 0; mask < 64; mask++) {
        const chosen = valued.filter((_, i) => mask & (1 << i));
        if (chosen.reduce((sum, row) => sum + Number(row.capitalRequired), 0) > budget) continue;
        best = Math.max(best, chosen.reduce((sum, row) => sum + row.npv, 0));
      }
      expect(Number(planAllocation(rows, { ...limits, budget, minimumCashReserve: 0 }, { ...healthy, cash: 500 }).portfolioNpv))
        .toBeCloseTo(best, 1);
    }
  });

  it("keeps the reserve and the cash that continuing projects need", () => {
    const rows = [proposal("a", 60, 24, { workingCapital: 5 }), proposal("b", 40, 16)];
    const plan = planAllocation(rows, limits, { ...healthy, cash: 90 }, 4);
    expect(plan).toMatchObject({ spendable: 66, binding: "reserve", committedCash: 4, capexDeployed: 60,
      workingCapitalDeployed: 5, capitalDeployed: 65, remainingBudget: 35, remainingCash: 21 });
    expect(approved(plan)).toEqual(["a"]);
    // The reserve already exceeds the cash on hand, so nothing is available.
    const empty = planAllocation(rows, limits, { ...healthy, cash: 12 });
    expect(empty).toMatchObject({ spendable: 0, binding: "reserve", capitalDeployed: 0, remainingCash: 12, weightedRisk: null });
    expect(reasons(empty)).toEqual({ a: ["capital"], b: ["capital"] });
  });

  it("uses the budget alone when cash is not verified and waits when neither is known", () => {
    const rows = [proposal("a", 60, 24)];
    expect(planAllocation(rows, limits, { ...healthy, cash: null })).toMatchObject({ spendable: 100, binding: "budget", remainingCash: null });
    expect(planAllocation(rows, { ...limits, budget: null }, healthy)).toMatchObject({ spendable: 130, binding: "reserve", remainingBudget: null });
    const waiting = planAllocation(rows, { ...limits, budget: null }, { ...healthy, cash: null });
    expect(waiting).toMatchObject({ spendable: null, binding: null, capitalDeployed: 0 });
    expect(reasons(waiting)).toEqual({ a: ["no_limit"] });
  });

  it("defers proposals above the risk limit, below the cost of capital or too large, and lists each reason", () => {
    const plan = planAllocation([
      proposal("risky", 20, 12, { riskScore: 9 }), proposal("weak", 40, 9), proposal("worst", 200, 10, { riskScore: 8 }),
      proposal("sound", 30, 12, { riskScore: 7 }),
    ], limits, healthy);
    expect(reasons(plan)).toEqual({ risky: ["risk"], weak: ["npv"], worst: ["risk", "npv", "capital"], sound: ["selected"] });
    expect(plan.weightedRisk).toBe(7);
  });

  it("weights risk by capital and breaks ties toward less capital and then less risk", () => {
    const plan = planAllocation([proposal("a", 60, 24, { riskScore: 6 }), proposal("b", 20, 10, { riskScore: 2 })], limits, healthy);
    expect(plan.weightedRisk).toBe(5);
    const tied = [proposal("first", 70, 27, { riskScore: 6 }), proposal("second", 70, 27, { riskScore: 3 })];
    expect(approved(planAllocation(tied, limits, healthy))).toEqual(["second"]);
    // At a 0% rate both projects gain exactly 10. The smaller commitment wins.
    const equal = [proposal("large", 90, 20), proposal("small", 60, 14)];
    expect(approved(planAllocation(equal, { ...limits, waccPct: 0 }, healthy))).toEqual(["small"]);
  });

  it("asks new spending to beat the costliest loan while repayment has priority", () => {
    // IRR is about 12.7%, above the 10% WACC and below the 16% loan.
    const rows = [proposal("modest", 50, 14), proposal("strong", 50, 22)];
    expect(approved(planAllocation(rows, limits, healthy))).toEqual(["modest", "strong"]);
    for (const position of [{ ...healthy, dscr: 1.24 }, { ...healthy, dscr: null, breachedCovenants: 1 }]) {
      const plan = planAllocation(rows, limits, position);
      expect(plan.debt).toEqual({ active: true, ratePct: 16, lenderName: "West" });
      expect(reasons(plan)).toEqual({ modest: ["debt"], strong: ["selected"] });
    }
    expect(debtPriority({ ...healthy, dscr: 1.25 }).active).toBe(false);
    expect(debtPriority({ ...healthy, dscr: null }).active).toBe(false);
    expect(debtPriority({ ...healthy, loans: [], dscr: 0.4 })).toEqual({ active: false, ratePct: null, lenderName: null });
  });

  it("rejects duplicate, excessive and negative inputs", () => {
    expect(() => planAllocation([proposal("a", 1, 1), proposal("a", 1, 1)], limits, healthy)).toThrow("Duplicate");
    expect(() => planAllocation(Array.from({ length: 13 }, (_, i) => proposal("p" + i, 1, 1)), limits, healthy)).toThrow("12");
    expect(() => planAllocation([], { ...limits, budget: -1 }, healthy)).toThrow(RangeError);
    expect(() => planAllocation([], { ...limits, minimumCashReserve: -1 }, healthy)).toThrow(RangeError);
    expect(planAllocation([], limits, healthy)).toMatchObject({ capitalDeployed: 0, portfolioNpv: 0, weightedRisk: null, combinations: 1, feasible: 1, decisions: [] });
  });
});

const ledger = (id: string, change: Partial<ProjectDTO> = {}): ProjectDTO => ({
  id, name: id, initialInvestment: 100, additionalCapital: 0, annualRevenue: 50, operatingCosts: 30, remainingCapex: 0,
  expectedReturnPct: 15, actualReturnPct: 12, liquidationValue: 40, riskScore: 4, strategicImportance: 5, decision: "review", ...change,
});
const review = (row: ProjectDTO, position = healthy, exits = {}, change = {}) =>
  recommendProjects([row], { ...limits, ...change }, position, exits).recommendations[0]!;

describe("risk- and liquidity-aware ledger recommendations", () => {
  it("continues when keeping the project is worth more than selling it, ignoring sunk capital", () => {
    // Five receipts of 20 at 10% are worth 75.82. Selling brings 40.
    expect(review(ledger("a"))).toEqual({
      projectId: "a", action: "continue", reasons: ["value"], hurdlePct: 10, holdValue: 75.82, netProceeds: 40, exitValue: 40,
      capexShortfall: 0, paybackYears: 5, discountedPaybackYears: null,
    });
  });

  it("lets exit costs and the time to sell change the recommendation", () => {
    const row = ledger("a", { liquidationValue: 80 });
    expect(review(row)).toMatchObject({ action: "exit", reasons: ["exit_value"], exitValue: 80 });
    expect(review(row, healthy, { a: { costPct: 5, months: 0 } })).toMatchObject({ action: "exit", netProceeds: 76, exitValue: 76 });
    // 76 received after a year at 10% is worth 69.09 today.
    expect(review(row, healthy, { a: { costPct: 5, months: 12 } })).toMatchObject({ action: "continue", netProceeds: 76, exitValue: 69.09 });
  });

  it("defers rather than exits a strategic project", () => {
    expect(review(ledger("a", { liquidationValue: 80, strategicImportance: 6 })))
      .toMatchObject({ action: "defer", reasons: ["exit_value", "strategic"] });
  });

  it("defers remaining capex above the risk limit or beyond the available cash", () => {
    expect(review(ledger("a", { riskScore: 8, remainingCapex: 15 }))).toMatchObject({ action: "defer", reasons: ["value", "risk"] });
    // Nothing is left to spend, so a high score alone does not stop the project.
    expect(review(ledger("a", { riskScore: 8 }))).toMatchObject({ action: "continue", reasons: ["value"] });
    const building = ledger("a", { remainingCapex: 30, liquidationValue: 10 });
    expect(review(building, { ...healthy, cash: 29 })).toMatchObject({ action: "defer", reasons: ["value", "liquidity"], capexShortfall: 10 });
    expect(review(building, { ...healthy, cash: 30 }).action).toBe("continue");
    expect(review(building, { ...healthy, cash: null }).action).toBe("continue");
    // A budget for new projects does not limit capex that is already under way.
    expect(review(building, healthy, {}, { budget: 0 }).action).toBe("continue");
  });

  it("spends the available cash once, on the most strategic project first", () => {
    const rows = [ledger("minor", { remainingCapex: 32, strategicImportance: 3, liquidationValue: 0 }),
      ledger("core", { remainingCapex: 35, strategicImportance: 9, liquidationValue: 0 })];
    const result = recommendProjects(rows, limits, { ...healthy, cash: 40 });
    expect(result.recommendations.map(row => [row.projectId, row.action])).toEqual([["minor", "defer"], ["core", "continue"]]);
    expect(result.committedCash).toBe(15);
    // A project already marked for exit does not hold any cash back.
    const leaving = recommendProjects([{ ...rows[1]!, decision: "exit" }], limits, { ...healthy, cash: 40 });
    expect(leaving).toMatchObject({ recommendations: [{ action: "continue" }], committedCash: 0 });
  });

  it("raises the hurdle to the costliest loan while repayment has priority", () => {
    const row = ledger("a", { liquidationValue: 70 });
    expect(review(row).action).toBe("continue");
    // At 16% the same receipts are worth 65.49, so the sale repays more debt than the project earns.
    expect(review(row, { ...healthy, dscr: 0.9 })).toMatchObject({ action: "exit", reasons: ["exit_value", "debt"], hurdlePct: 16, holdValue: 65.49 });
    expect(review(row, { ...healthy, dscr: 0.9 }, {}, { waccPct: 18 })).toMatchObject({ hurdlePct: 18, reasons: ["exit_value"] });
  });

  it("rejects invalid exit terms", () => {
    for (const terms of [{ costPct: -1, months: 0 }, { costPct: 101, months: 0 }, { costPct: 0, months: 0.5 }, { costPct: 0, months: -1 }]) {
      expect(() => review(ledger("a"), healthy, { a: terms })).toThrow(RangeError);
    }
    expect(recommendProjects([], limits, healthy)).toEqual({ recommendations: [], committedCash: 0 });
  });
});
