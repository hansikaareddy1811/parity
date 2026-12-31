import { expect, it } from "vitest";
import { evaluatePortfolio } from "../capital";
import { compareOutcomes, exitCandidate, profitDrivers, rankLoanPressure, weakProjects } from "../priorities";
import { demoLoans, demoProjects, demoStatement, healthyLoans, healthyStatement } from "./fixtures";

it("ranks facilities by the cash they claim and leaves out repaid ones", () => {
  const ranked = rankLoanPressure(demoLoans);
  expect(ranked[0]).toMatchObject({ lenderName: "Western Mobility Finance", annualRepayment: 125.16, sharePct: 36.4685 });
  const loan = healthyLoans[0]!;
  const tied = rankLoanPressure([
    { ...loan, id: "low", interestRatePct: "8" }, { ...loan, id: "high", interestRatePct: "12" }, { ...loan, id: "repaid", principalOutstanding: "0" },
  ]);
  expect(tied.map(row => row.loanId)).toEqual(["high", "low"]);
  expect(rankLoanPressure([{ ...loan, monthlyRepayment: "0" }])[0]!.sharePct).toBeNull();
});

it("lists projects below the cost of capital and prefers an engine exit for a sale", () => {
  const { projects } = evaluatePortfolio(demoProjects);
  const weak = weakProjects(projects, 12);
  expect(weak.map(row => row.project.name)).toEqual(["EV Fleet Leasing Batch B", "Urban Charging Hubs", "Battery Assembly Pilot"]);
  expect(weak.every(row => row.negativeNpv)).toBe(true);
  expect(weak.at(-1)).toMatchObject({ belowWacc: false, project: { irrPct: null } });
  expect(exitCandidate(weak)?.name).toBe("Urban Charging Hubs");
  expect(exitCandidate(weak.slice(0, 1))?.name).toBe("EV Fleet Leasing Batch B");
  expect(exitCandidate([])).toBeNull();
});

it("splits revenue between costs, interest and other charges", () => {
  expect(profitDrivers(demoStatement)).toEqual({ operatingCosts: 1180, operatingCostPct: 80.8219, interestToEbitdaPct: 57.1429, otherCharges: 102 });
  expect(profitDrivers({ ...healthyStatement, ebitda: "-5" })?.interestToEbitdaPct).toBeNull();
  for (const field of ["revenue", "ebitda", "interestExpense", "netIncome"]) expect(profitDrivers({ ...healthyStatement, [field]: null })).toBeNull();
});

it("compares two projections on each lender measure", () => {
  const a = { totalDebt: 100, monthlyDebtService: 5, dscr: 1.2, breachedCovenants: 1 };
  expect(compareOutcomes(a, a)).toEqual({ totalDebt: "tie", monthlyDebtService: "tie", dscr: "tie", breachedCovenants: "tie" });
  expect(compareOutcomes(a, { totalDebt: 90, monthlyDebtService: 6, dscr: 1.1, breachedCovenants: 0 }))
    .toEqual({ totalDebt: "second", monthlyDebtService: "first", dscr: "first", breachedCovenants: "second" });
  expect(compareOutcomes({ ...a, dscr: null }, a).dscr).toBeNull();
  expect(compareOutcomes(a, { ...a, dscr: null }).dscr).toBeNull();
});
