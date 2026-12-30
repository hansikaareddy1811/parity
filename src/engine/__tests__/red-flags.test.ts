import { describe, expect, it } from "vitest";
import { evaluatePortfolio } from "../capital";
import { calculateRatios, type FinancialStatementDTO } from "../ratios";
import { detectRedFlags } from "../red-flags";
import { demoLoans, demoProjects, demoStatement, healthyLoans, healthyStatement } from "./fixtures";

function flags(overrides: Partial<FinancialStatementDTO>) {
  const result = calculateRatios({ ...healthyStatement, ...overrides }, healthyLoans);
  return detectRedFlags(result, [], healthyLoans);
}

describe("prioritized red flags", () => {
  it("leaves healthy companies and exact trigger boundaries clear", () => {
    expect(flags({})).toEqual([]);
    expect(flags({
      currentAssets: 180, totalDebt: 1500, interestExpense: 200,
      operatingCashFlow: 150, previousNetMarginPct: 8,
    })).toEqual([]);
  });

  it("routes Gensol to survival, debt and capital with evidence for each action", () => {
    const score = calculateRatios(demoStatement, demoLoans);
    const { projects } = evaluatePortfolio(demoProjects);
    const result = detectRedFlags(score, projects, demoLoans);
    expect(result.map((f) => [f.id, f.severity, f.targetModule])).toEqual([
      ["liquidity-crunch", "critical", "survival"],
      ["debt-service-stress", "critical", "debt"],
      ["excessive-borrowing", "warning", "debt"],
      ["underperforming-capital", "warning", "capital"],
    ]);
    for (const item of result) {
      for (const text of [item.problem, item.evidence, item.impact, item.action]) {
        expect(text.trim().length).toBeGreaterThan(0);
      }
    }
    expect(result[0]?.evidence).toContain("0.88×");
    expect(result[1]?.evidence).toContain("0.6556×");
    expect(result[2]?.evidence).toContain("3.25×");
    expect(result[3]?.evidence).toContain("Urban Charging Hubs");
    expect(result[3]?.evidence).toContain("Battery Assembly Pilot");
    expect(result[3]?.evidence).not.toContain("EV Fleet Leasing");
  });

  it("uses unrounded values even when display rounding lands on the threshold", () => {
    expect(flags({
      currentAssets: "179.999", totalDebt: "1500.001", interestExpense: "200.001",
    }).map((f) => f.id)).toEqual(["liquidity-crunch", "debt-service-stress", "excessive-borrowing"]);
  });

  it("flags negative cash, nonpositive equity and a loss without inventing missing ratios", () => {
    const result = flags({ operatingCashFlow: -12, interestExpense: 0, totalEquity: -1, netIncome: -15 });
    expect(result.map((f) => f.problem)).toEqual([
      "Debt Service Stress", "Negative Operating Cash Flow", "Nonpositive Equity", "Negative Net Margin",
    ]);
    expect(result[0]?.evidence).toContain("unavailable");
    expect(result[3]?.evidence).toContain("-1%");
    expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity|null|undefined/);
  });

  it("compares only a supplied prior margin and emits a single warning for a decline", () => {
    expect(flags({ previousNetMarginPct: 10 })).toMatchObject([{
      problem: "Declining Net Margin", evidence: "Net margin fell from 10% to 8%.",
    }]);
    expect(flags({ previousNetMarginPct: 10, netIncome: -15 })).toHaveLength(1);
    expect(flags({ previousNetMarginPct: 5 })).toEqual([]);
  });
});
