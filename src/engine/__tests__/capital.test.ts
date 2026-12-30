import { describe, expect, it } from "vitest";
import { evaluatePortfolio, type ProjectDTO } from "../capital";
import { demoProjects } from "./fixtures";

const healthy: ProjectDTO = {
  id: "solar", name: "Solar EPC", initialInvestment: "80", additionalCapital: "20",
  remainingCapex: "20", annualRevenue: "150", operatingCosts: "100",
  expectedReturnPct: "14", actualReturnPct: "14", liquidationValue: "60",
  riskScore: 3, strategicImportance: 5, decision: "review",
};

describe("five-year capital allocation", () => {
  it("discounts five equal year-end receipts against both deployed and remaining capital", () => {
    expect(evaluatePortfolio([healthy])).toMatchObject({
      companyWaccPct: 12, totalInvested: 100, performingCount: 1, underperformingCount: 0,
      freedCashFromExits: 0,
      projects: [{
        totalInvested: 100, annualNetCashFlow: 50, remainingCapex: 20, roiPct: 108.3333,
        roicPct: 50, roicBasis: "preTaxCashProxy", npv: 60.24,
        irrPct: 30.772, verdict: "continue", decision: "review",
      }],
    });
  });

  it("uses reported after-tax operating profit and average capital when supplied", () => {
    const operatingReturn = { nopat: "19", averageInvestedCapital: "95" };
    const result = evaluatePortfolio([{ ...healthy, operatingReturn }]);
    expect(result.projects[0]).toMatchObject({ roicPct: 20, roicBasis: "nopat" });
  });

  it("matches all five Gensol projects and keeps deployed capital distinct from future capex", () => {
    expect(evaluatePortfolio(demoProjects)).toMatchObject({
      totalInvested: 1620, performingCount: 2, underperformingCount: 3, freedCashFromExits: 0,
      projects: [
        { name: "Solar EPC Core", performing: true, npv: 72.67, irrPct: 18.5917, verdict: "continue" },
        { name: "O&M Contracts", npv: 62.17, irrPct: 46.6153, verdict: "continue" },
        { name: "EV Fleet Leasing Batch B", performing: false, npv: -654.73, irrPct: -20.061, verdict: "review" },
        { name: "Urban Charging Hubs", npv: -159.95, irrPct: -33.1698, verdict: "exit" },
        { name: "Battery Assembly Pilot", npv: -118.81, irrPct: null, verdict: "exit" },
      ],
    });
  });

  it("releases liquidation proceeds only for selected exits and leaves the baseline intact", () => {
    const decisions = demoProjects.map((project) =>
      project.strategicImportance <= 5 ? { ...project, decision: "exit" as const } : project,
    );
    expect(evaluatePortfolio(decisions).freedCashFromExits).toBe(109.5);
    expect(evaluatePortfolio(demoProjects).freedCashFromExits).toBe(0);
    expect(() => evaluatePortfolio([...decisions, decisions[0]!])).toThrow("Duplicate project ID");
  });

  it("does not report an IRR for nonpositive receipts and respects the strategic cutoff", () => {
    const loss = { ...healthy, annualRevenue: "0" };
    const protectedAsset = { ...loss, id: "priority", strategicImportance: 6 };
    const result = evaluatePortfolio([loss, protectedAsset]);
    expect(result.projects).toMatchObject([
      { annualNetCashFlow: -100, irrPct: null, verdict: "exit" },
      { annualNetCashFlow: -100, irrPct: null, verdict: "review" },
    ]);
    expect(evaluatePortfolio([{ ...healthy, annualRevenue: 100 }]).projects[0]?.irrPct).toBeNull();
  });

  it("returns unavailable ratios and IRR when there is no upfront investment", () => {
    const free = { ...healthy, initialInvestment: 0, additionalCapital: 0, remainingCapex: 0 };
    expect(evaluatePortfolio([free], 0).projects[0]).toMatchObject({
      roiPct: null, roicPct: null, irrPct: null, npv: 250, verdict: "review",
    });
  });

  it("supports zero IRR and a zero WACC without division by the discount rate", () => {
    const result = evaluatePortfolio([{ ...healthy, annualRevenue: "124" }], 0);
    expect(result.projects[0]).toMatchObject({ npv: 0, irrPct: 0, verdict: "review" });
  });

  it("decides before rounding, including exactly at a positive hurdle rate", () => {
    // At 25%, the five discounted receipts are 2500, 2000, 1600, 1280, 1024.
    const tie = { ...healthy, annualRevenue: "3225", initialInvestment: "8364" };
    const evaluate = (outlay: string) =>
      evaluatePortfolio([{ ...tie, initialInvestment: outlay }], 25).projects[0];
    expect(evaluate("8364")).toMatchObject({ npv: 0, irrPct: 25, verdict: "review" });
    expect(evaluate("8363.9999")).toMatchObject({ npv: 0, irrPct: 25, verdict: "continue" });
    expect(evaluate("8364.0001")).toMatchObject({ npv: 0, irrPct: 25, verdict: "exit" });
  });

  it("accumulates precise values across projects before rounding portfolio totals", () => {
    const small = {
      ...healthy, initialInvestment: "0.004", additionalCapital: 0, remainingCapex: 0,
      liquidationValue: "0.004", decision: "exit" as const,
    };
    const result = evaluatePortfolio([small, { ...small, id: "other" }]);
    expect(result.totalInvested).toBe(0.01);
    expect(result.freedCashFromExits).toBe(0.01);
    expect(result.projects[0]?.verdict).toBe("continue");
  });

  it("rejects impossible discount factors and negative capital inputs", () => {
    expect(() => evaluatePortfolio([healthy], -100)).toThrow("WACC");
    expect(() => evaluatePortfolio([{ ...healthy, remainingCapex: "-1" }])).toThrow("nonnegative");
  });

  it("returns an empty summary for an empty project ledger", () => {
    expect(evaluatePortfolio([])).toEqual({
      totalInvested: 0, performingCount: 0, underperformingCount: 0,
      freedCashFromExits: 0, companyWaccPct: 12, projects: [],
    });
  });
});
