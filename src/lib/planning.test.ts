import { expect, it } from "vitest";
import { cleanFigure } from "@/components/pilot/ValueField";
import { covenantRules, limitText, parseLimit } from "./covenants";
import { fieldLabel } from "./drafts";
import { amount, describeTerms, emptyPlan, flow, noTerms, proposalInput, savedPlan } from "./planning";

it("reads typed figures without changing their value", () => {
  const cases = [["1,250.50", "1250.50"], ["₹ 40", "40"], ["−3.5", "-3.5"], [".5", "0.5"], ["-.5", "-0.5"], ["007", "7"], ["0", "0"], ["5.", "5"], ["8.5%", "8.5"], ["", ""]];
  for (const [typed, clean] of cases) expect(cleanFigure(typed!)).toBe(clean);
  expect(amount.safeParse("12.345").success).toBe(false);
  expect(amount.safeParse("-1").success).toBe(false);
  expect(flow.safeParse("-1.25").success).toBe(true);
});

it("shows and reads covenant limits exactly", () => {
  for (const [stored, shown] of [["1.2500", "1.25"], ["10.0000", "10"], ["10", "10"], ["3.0050", "3.005"], [null, ""]] as const) expect(limitText(stored)).toBe(shown);
  for (const [typed, limit] of [["1.25", "1.25"], ["1.25x", "1.25"], ["2 times", "2"], ["0", null], ["-1", null], ["1.23456", null], ["", null]] as const) {
    expect(parseLimit(typed)).toBe(limit);
  }
  expect(covenantRules.map(rule => fieldLabel(rule.field)))
    .toEqual(["Minimum DSCR", "Maximum debt to equity", "Minimum current ratio", "Minimum interest coverage"]);
});

it("describes lender terms in words and prefers the refinance rate to a rate cut", () => {
  expect(describeTerms(noTerms)).toBe("original terms");
  expect(describeTerms({ ...noTerms, rateReductionBps: 150, interestOnlyMonths: 1 })).toBe("150 bps lower, 1-month interest-only period");
  expect(describeTerms({ ...noTerms, rateReductionBps: 150, refinanceRatePct: 9.5 })).toBe("refinanced at 9.50%");
});

it("falls back to an empty plan when a stored plan cannot be read, and keeps its revision", () => {
  const row = (plan: unknown) => [{ assumptionsJson: { rateReductionBps: 25 } }, { assumptionsJson: { kind: "capital_plan", revision: 3, plan } }];
  expect(savedPlan(row({ ...emptyPlan, budget: "10" }))).toEqual({ revision: 3, plan: { ...emptyPlan, budget: "10" } });
  expect(savedPlan(row({ budget: "ten" }))).toEqual({ revision: 3, plan: emptyPlan });
  expect(savedPlan([])).toEqual({ revision: 0, plan: emptyPlan });
});

it("needs capital in every proposal", () => {
  const proposal = {
    id: "5d1f0c42-7a3e-4b18-9c60-000000000001", name: " Hub ", initialCapex: "0", workingCapital: "0", terminalValue: "0", cashFlows: ["1"],
    rampUpYears: 0, discountRatePct: null, taxRatePct: 0, depreciationRatePct: 0, riskScore: 1, strategicImportance: 1,
  };
  expect(proposalInput.safeParse(proposal).error?.issues[0]?.path).toEqual(["initialCapex"]);
  expect(proposalInput.parse({ ...proposal, workingCapital: "1" }).name).toBe("Hub");
});
