import { describe, expect, it } from "vitest";
import type { AllocationLimits, CompanyPosition } from "../allocation";
import { evaluatePortfolio } from "../capital";
import type { ProposalDTO } from "../investment";
import {
  addPlanCash, allocateCash, claimInvestments, compareTurnaround, exitCash, noDebtPlan, portfolioValue, type CashPool, type TurnaroundOutcome,
} from "../turnaround-plan";
import { demoProjects } from "./fixtures";

const empty: CashPool = {
  openingCash: 20, exitProceeds: 0, exitCosts: 0, workingCapital: 0, prepayments: 0, fees: 0,
  committedCapex: 0, investments: 0, waiting: 0, minimumReserve: 0,
};

describe("single cash pool", () => {
  it("runs one balance through every source and claim", () => {
    const result = allocateCash({
      ...empty, exitProceeds: "45", exitCosts: "4.50", workingCapital: "10.10", prepayments: 45, fees: "1.30", committedCapex: 2, investments: 8, waiting: 3, minimumReserve: 5,
    });
    expect(result.entries.map(row => [row.key, row.module, row.amount, row.balance])).toEqual([
      ["opening", "radar", 20, 20], ["exits", "capital", 45, 65], ["exitCosts", "capital", -4.5, 60.5], ["workingCapital", "survival", 10.1, 70.6],
      ["prepayments", "debt", -45, 25.6], ["fees", "debt", -1.3, 24.3], ["projects", "capital", -2, 22.3], ["investments", "capital", -8, 14.3], ["waiting", "capital", -3, 11.3],
    ]);
    expect(result).toMatchObject({ sources: 70.6, claims: 59.3, debtClaims: 46.3, capitalClaims: 13, closing: 11.3, reserve: 5, shortfall: 0, status: "clear" });
  });

  it("reports the exact shortfall when the same freed cash is spent twice", () => {
    // Exits free 45. Debt Lab repays 45 and Capital commits 45, so 20 of opening cash is 25 short.
    const twice = allocateCash({ ...empty, exitProceeds: 45, prepayments: 45, waiting: 45, minimumReserve: "2.50" });
    expect(twice).toMatchObject({ closing: -25, shortfall: 27.5, status: "overdrawn" });
    const reserve = allocateCash({ ...empty, investments: "18.01", minimumReserve: 2 });
    expect(reserve).toMatchObject({ closing: 1.99, shortfall: 0.01, status: "below_reserve" });
    expect(allocateCash({ ...empty, investments: 18, minimumReserve: 2 })).toMatchObject({ closing: 2, shortfall: 0, status: "clear" });
  });

  it("has no conflict before a plan claims cash and no verdict without verified cash", () => {
    expect(allocateCash({ ...empty, minimumReserve: 50 })).toMatchObject({ status: "clear", shortfall: 0, claims: 0 });
    const unknown = allocateCash({ ...empty, openingCash: null, prepayments: 5 });
    expect(unknown).toMatchObject({ status: "unverified", closing: null, shortfall: null, sources: null, claims: 5 });
    expect(unknown.entries.every(row => row.balance === null)).toBe(true);
    expect(() => allocateCash({ ...empty, fees: -1 })).toThrow(RangeError);
    // An overdrawn opening balance is a real position, not invalid input.
    expect(allocateCash({ ...empty, openingCash: -3, fees: 1 })).toMatchObject({ closing: -4, shortfall: 4, status: "overdrawn" });
  });
});

describe("investment claims", () => {
  const proposal = (id: string, initialCapex: number): ProposalDTO => ({
    id, name: "Plant " + id, initialCapex, riskScore: 3, strategicImportance: 5, cashFlows: Array(5).fill(initialCapex * 0.6),
  });
  const proposals = [proposal("a", 8), proposal("b", 12)];
  const limits: AllocationLimits = { budget: null, minimumCashReserve: 0, maxRiskScore: 7, waccPct: 12 };
  const position = (cash: number | null): CompanyPosition => ({ cash, loans: [], dscr: 2, breachedCovenants: 0 });

  it("measures what the debt plan took from proposals that company cash had covered", () => {
    const same = claimInvestments(proposals, [], limits, position(20), 20);
    expect(same).toMatchObject({ waiting: 0, waitingProposals: [], allocation: { capitalDeployed: 20 } });
    const squeezed = claimInvestments(proposals, [], limits, position(9), 20);
    expect(squeezed).toMatchObject({ waiting: 12, waitingProposals: ["Plant b"], allocation: { capitalDeployed: 8 } });
  });

  it("treats a stated budget as the commitment, even above the cash available", () => {
    const over = claimInvestments(proposals, [], { ...limits, budget: 25 }, position(9), 9);
    expect(over).toMatchObject({ waiting: 12, allocation: { capitalDeployed: 8 } });
    const unverified = claimInvestments(proposals, [], { ...limits, budget: 10 }, position(null), null);
    expect(unverified).toMatchObject({ waiting: 0, allocation: { capitalDeployed: 8 } });
  });
});

describe("plan cash in the weekly forecast", () => {
  const weeks = Array.from({ length: 13 }, (_, index) => ({ week: index + 1, inflows: "10.00", operatingOutflows: "8.00", debtService: "1.00" }));

  it("nets exit proceeds after costs", () => {
    const projects = [
      { id: "a", name: "A", decision: "exit" as const, liquidationValue: "40" }, { id: "b", name: "B", decision: "exit" as const, liquidationValue: 10 },
      { id: "c", name: "C", decision: "review" as const, liquidationValue: 99 },
    ];
    expect(exitCash(projects, { a: { costPct: "5", months: 2 } }))
      .toEqual({ proceeds: 50, costs: 2, receipts: [{ name: "A", months: 2, amount: 38 }, { name: "B", months: 0, amount: 10 }] });
    expect(exitCash(projects.slice(2))).toEqual({ proceeds: 0, costs: 0, receipts: [] });
  });

  it("repays debt from the earliest proceeds and pays the rest in when it arrives", () => {
    const receipts = [{ months: 2, amount: 38 }, { months: 0, amount: 10 }, { months: 6, amount: 4 }];
    const debt = { appliedPaydown: 25, unappliedCash: 25, fees: 0, cashFromBalance: 0 };
    const plan = addPlanCash(weeks, { receipts, debt, investments: "6.00" });
    // Two months is 60.8 days, which falls in Week 9. 10 + 38 less 25 leaves 23.
    expect(plan.weeks[0]).toMatchObject({ planInflows: "0.00", planOutflows: "6.00", inflows: "10.00" });
    expect(plan.weeks[8]).toMatchObject({ planInflows: "23.00", planOutflows: "0.00" });
    expect(plan.afterHorizon).toBe(4);
  });

  it("charges the company when selling costs leave proceeds short of the paydown", () => {
    const debt = { appliedPaydown: 50, unappliedCash: 0, fees: 3, cashFromBalance: 3 };
    const plan = addPlanCash(weeks, { receipts: [{ months: 0, amount: 48 }], debt, investments: 0 });
    expect(plan.weeks[0]).toMatchObject({ planInflows: "0.00", planOutflows: "2.00" });
    expect(addPlanCash(weeks, { receipts: [], debt: noDebtPlan, investments: 0 }).weeks.every(row => row.planOutflows === "0.00")).toBe(true);
  });
});

describe("baseline against the combined turnaround", () => {
  const before: TurnaroundOutcome = {
    grade: "F", shortfallWeek: 9, closingCash: -13.8, totalDebt: 1300, monthlyDebtService: 28.6, dscr: 0.6, breachedCovenants: 4, portfolioNpv: -20,
  };

  it("adds the NPV of retained projects to approved proposals", () => {
    const { projects } = evaluatePortfolio(demoProjects);
    const kept = projects.map((row, index) => ({ ...row, decision: index ? "exit" as const : "continue" as const }));
    expect(portfolioValue(kept, "1.50")).toBeCloseTo(projects[0]!.npv + 1.5, 2);
    expect(portfolioValue([])).toBeNull();
    expect(portfolioValue([], 3)).toBe(3);
  });

  it("scores each measure in the direction that helps the company", () => {
    const after = { ...before, grade: "D" as const, shortfallWeek: null, closingCash: 5, totalDebt: 1190.5, monthlyDebtService: 20.95, dscr: 0.89, breachedCovenants: 2, portfolioNpv: 10 };
    expect(new Set(Object.values(compareTurnaround(before, after)))).toEqual(new Set(["better"]));
    expect(new Set(Object.values(compareTurnaround(after, before)))).toEqual(new Set(["worse"]));
    expect(new Set(Object.values(compareTurnaround(before, before)))).toEqual(new Set(["same"]));
    const blank: TurnaroundOutcome = {
      grade: null, shortfallWeek: undefined, closingCash: null, totalDebt: null, monthlyDebtService: null, dscr: null, breachedCovenants: null, portfolioNpv: null,
    };
    expect(new Set(Object.values(compareTurnaround(before, blank)))).toEqual(new Set([null]));
    expect(compareTurnaround({ ...before, shortfallWeek: null }, { ...before, shortfallWeek: null }).shortfallWeek).toBe("same");
  });
});
