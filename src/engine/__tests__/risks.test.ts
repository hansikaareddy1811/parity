import { describe, expect, it } from "vitest";
import { gensolDemo } from "@/fixtures/gensol";
import { buildActionPlan, type ActionInput } from "../action-plan";
import { evaluatePortfolio } from "../capital";
import { simulateDebt, type DebtScenarioInput } from "../debt";
import { assessHealth, projectHealth, type PartialStatementDTO } from "../partial";
import { recommendStrategy, type ScenarioOutcome } from "../restructuring";
import { rankRisks, type Risk, type RiskInput } from "../risks";
import { simulateSurvival } from "../survival";
import { analyzeTrends, type TrendPeriodInput } from "../trends";
import { claimInvestments } from "../turnaround-plan";
import { demoCovenants, demoLoans, demoProjects, demoStatement, demoSurvival, healthyLoans, healthyStatement } from "./fixtures";

const none: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };
const still = { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0 };
const close = (year: number, change: Partial<PartialStatementDTO>): TrendPeriodInput => ({
  label: "FY" + year, periodStart: `20${year - 1}-04-01`, periodEnd: `20${year}-03-31`, statement: { ...healthyStatement, ...change },
  loans: healthyLoans, repaymentBasis: "current",
});
function input(statement: PartialStatementDTO, change: Partial<RiskInput> = {}): RiskInput {
  const loans = change.loans ?? healthyLoans;
  return { scorecard: assessHealth(statement, loans), statement, loans, covenants: [], weeks: null, projects: [], waccPct: 12, trends: analyzeTrends([]), ...change };
}
const find = <Id extends Risk["id"]>(risks: Risk[], id: Id) => risks.find((row): row is Extract<Risk, { id: Id }> => row.id === id);

describe("ranked risks", () => {
  it("leads with the cash shortfall, then breaches, for the demo company", () => {
    const { projects } = evaluatePortfolio(demoProjects);
    const risks = rankRisks(input(demoStatement, {
      loans: demoLoans, weeks: simulateSurvival(demoSurvival, still).weeks, projects,
      covenants: simulateDebt(demoLoans, demoCovenants, demoStatement, none).covenants,
    }));
    expect(risks).toHaveLength(5);
    expect(risks.slice(0, 3).map(row => row.id)).toEqual(["cash-shortfall", "covenant-breach", "debt-service"]);
    // Operations earn 362.60 against 309.10 of costs. Debt service of 85.80 creates the gap.
    expect(risks[0]).toMatchObject({ week: 9, lowest: -15.01, receipts: 362.6, operating: 309.1, debtService: 85.8, cause: "debt_service", severity: "critical" });
    expect(find(risks, "debt-service")).toMatchObject({ lenderName: "Western Mobility Finance", annualService: 343.2, cause: "repayments" });
    const severities = risks.map(row => row.severity);
    expect(severities).toEqual([...severities].sort());
    expect(rankRisks(input(demoStatement, { loans: demoLoans, projects }), 99).some(row => row.id === "weak-projects")).toBe(true);
  });

  it("reports nothing for a healthy company", () => {
    const weeks = simulateSurvival({ ...demoSurvival, startingCash: 500 }, still).weeks;
    expect(rankRisks(input(healthyStatement, { weeks }))).toEqual([]);
  });

  it("separates an operating shortfall from one caused by debt", () => {
    const weeks = [{ week: 1, inflow: 5, outflow: 9, debtService: 1, netCashFlow: -5, endingCash: -5 }];
    expect(rankRisks(input(healthyStatement, { weeks }))[0]).toMatchObject({ cause: "operations", lowest: -5 });
  });

  it("explains each ratio by the figure that drives it", () => {
    const weak: PartialStatementDTO = {
      ...healthyStatement, ebitda: 20, interestExpense: 24, netIncome: -30, operatingCashFlow: -10, currentAssets: 100, inventory: 60, totalEquity: -5,
    };
    const risks = rankRisks(input(weak), 9);
    expect(find(risks, "debt-service")).toMatchObject({ cause: "interest" });
    expect(find(risks, "cash-flow")).toMatchObject({ cause: "operations", freeCashFlow: -70 });
    expect(find(risks, "liquidity")).toMatchObject({ cause: "inventory", inventorySharePct: 60 });
    expect(find(risks, "leverage")).toMatchObject({ cause: "equity", severity: "critical", debtToEquity: null });
    expect(find(risks, "losses")).toMatchObject({ cause: "interest", netMarginPct: -2 });
    const other = rankRisks(input({ ...weak, ebitda: -5, currentAssets: 0, inventory: 0, operatingCashFlow: 10, totalEquity: 60 }), 9);
    expect(find(other, "cash-flow")).toMatchObject({ cause: "capex" });
    expect(find(other, "liquidity")).toMatchObject({ cause: "current_liabilities", inventorySharePct: null });
    expect(find(other, "leverage")).toMatchObject({ cause: "debt_level", severity: "warning" });
    expect(find(other, "losses")).toMatchObject({ cause: "operating_costs" });
    expect(find(rankRisks(input({ ...weak, currentAssets: 100, inventory: 10 }), 9), "liquidity")).toMatchObject({ cause: "current_liabilities" });
  });

  it("handles debt servicing pressure without an open lender or an interest charge", () => {
    const scorecard = assessHealth(healthyStatement, healthyLoans);
    const risks = rankRisks(input(healthyStatement, {
      loans: [], scorecard: { ...scorecard, ratios: { ...scorecard.ratios, interestCoverage: null }, indicators: { ...scorecard.indicators, debtServicing: "watch" } },
    }));
    expect(risks).toEqual([expect.objectContaining({ id: "debt-service", severity: "warning", lenderName: null, sharePct: null, cause: "repayments" })]);
  });

  it("blames debt growth only when it outpaces revenue", () => {
    const geared = { totalEquity: 60 };
    const outpaced = analyzeTrends([close(24, { totalDebt: 150, revenue: 1400 }), close(25, {})]);
    expect(find(rankRisks(input({ ...healthyStatement, ...geared }, { trends: outpaced })), "leverage")).toMatchObject({ cause: "debt_growth", debtGrowthPct: 60 });
    const slower = analyzeTrends([close(24, { totalDebt: 239, revenue: 1000 }), close(25, {})]);
    expect(find(rankRisks(input({ ...healthyStatement, ...geared }, { trends: slower })), "leverage")).toMatchObject({ cause: "debt_level" });
  });

  it("raises loans that mature within a year and marks the nearest as critical", () => {
    const soon = { ...healthyLoans[0]!, remainingMonths: 9 };
    expect(find(rankRisks(input(healthyStatement, { loans: [soon] })), "maturity"))
      .toMatchObject({ severity: "warning", months: 9, principal: 240, lenders: ["Term lender"] });
    const due = [soon, { ...soon, id: "b", remainingMonths: 3 }, { ...soon, id: "c", principalOutstanding: 0, remainingMonths: 1 }, { ...soon, id: "d", remainingMonths: null }];
    expect(find(rankRisks(input(healthyStatement, { loans: due })), "maturity")).toMatchObject({ severity: "critical", months: 3, principal: 480 });
  });

  it("names the weakest project and why it loses value", () => {
    const { projects } = evaluatePortfolio(demoProjects);
    const risks = rankRisks(input(healthyStatement, { projects }));
    expect(risks[0]).toMatchObject({ id: "weak-projects", count: 3, worst: "Urban Charging Hubs" });
    const [row] = evaluatePortfolio([{ ...demoProjects[0]!, annualRevenue: 5, operatingCosts: 9 }]).projects;
    expect(rankRisks(input(healthyStatement, { projects: [row!] }))[0]).toMatchObject({ cause: "negative_cash", annualNetCashFlow: -4 });
    const [low] = evaluatePortfolio([{ ...demoProjects[0]!, initialInvestment: 100, additionalCapital: 0, remainingCapex: 0, annualRevenue: 25, operatingCosts: 5, liquidationValue: 0 }]).projects;
    expect(rankRisks(input(healthyStatement, { projects: [low!] }))[0]).toMatchObject({ cause: "low_return" });
  });
});

describe("grade after a debt plan", () => {
  it("matches the verified grade without new terms, improves with a paydown and keeps gaps masked", () => {
    expect(projectHealth(demoStatement, demoLoans, none)!.ratios.dscr).toBe(assessHealth(demoStatement, demoLoans).ratios.dscr);
    const plan = { ...none, principalPaydownFromCash: 109.5, tenureExtensionMonths: 24 };
    expect(projectHealth(demoStatement, demoLoans, plan)!.ratios).toMatchObject({
      dscr: simulateDebt(demoLoans, [], demoStatement, plan).after.dscr, debtToEquity: simulateDebt(demoLoans, [], demoStatement, plan).after.debtToEquity,
    });
    const partial = projectHealth({ ...demoStatement, revenue: null }, demoLoans, plan)!;
    expect(partial).toMatchObject({ distressGrade: null, indicators: { profitability: null }, ratios: { netMarginPct: null } });
    expect(projectHealth(demoStatement, [{ ...demoLoans[0]!, remainingMonths: null }], plan)).toBeNull();
  });
});

describe("recommended strategy", () => {
  const row = (key: ScenarioOutcome["key"], change: Partial<ScenarioOutcome>): ScenarioOutcome => ({
    key, monthlyDebtService: 20, dscr: 1.3, breachedCovenants: 1, lifetimeInterest: 100, fees: 0, dueAtMaturity: 0, extraCost: 0, ...change,
  });
  const pick = (rate: Partial<ScenarioOutcome> | null, tenure: Partial<ScenarioOutcome> | null, combined: Partial<ScenarioOutcome> | null) => recommendStrategy({
    baseline: row("baseline", {}), rate: rate && row("rate", rate), tenure: tenure && row("tenure", tenure), combined: combined && row("combined", combined),
  })?.key ?? null;

  it("prefers fewer breaches, then coverage, then lifetime cost, then the lower payment", () => {
    expect(pick({}, {}, { breachedCovenants: 0, extraCost: 90 })).toBe("combined");
    expect(pick({ dscr: 1.24 }, { extraCost: 30 }, { dscr: null })).toBe("tenure");
    expect(pick({ extraCost: -5 }, { extraCost: 30 }, { extraCost: 10 })).toBe("rate");
    expect(pick({}, { monthlyDebtService: 18 }, {})).toBe("tenure");
    expect(pick(null, null, null)).toBeNull();
  });
});

describe("30, 60 and 90-day plan", () => {
  const limits = { budget: null, minimumCashReserve: 0, maxRiskScore: 7, waccPct: 12 };
  const position = { cash: 5, loans: [], dscr: 2, breachedCovenants: 0 };
  const proposals = [4, 9].map(size => ({ id: "p" + size, name: "Line " + size, initialCapex: size, riskScore: 2, strategicImportance: 5, cashFlows: Array(5).fill(size) }));
  const quiet: ActionInput = {
    missingRecords: 0, debtUnreconciled: false, covenants: { onFile: 2, pending: 0, breached: 0 }, hasForecast: false,
    recovery: { days: { receivables: 0, inventory: 0, payables: 0 }, cash: { receivables: 0, inventory: 0, payables: 0 } },
    lenders: null, exits: [], claims: claimInvestments([], [], limits, position, 5), projects: [], allocation: { status: "clear", shortfall: 0 },
  };
  const steps = (change: Partial<ActionInput>) => buildActionPlan({ ...quiet, ...change }).map(row => [row.window, row.id, row.subject]);

  it("lists only the covenant test for a company with nothing else to do", () => {
    expect(steps({})).toEqual([[90, "test-covenants", null]]);
    expect(steps({ covenants: { onFile: 0, pending: 0, breached: 0 } })).toEqual([[30, "set-covenants", null]]);
    expect(steps({ covenants: { onFile: 2, pending: 1, breached: 1 } }).map(row => row[1])).toEqual(["set-covenants", "open-lender-talks", "test-covenants"]);
  });

  it("orders records, cash, lenders, projects and proposals by window", () => {
    const projects = gensolDemo.projects;
    const claims = claimInvestments(proposals, projects, limits, position, 14);
    const plan = buildActionPlan({
      ...quiet, missingRecords: 2, debtUnreconciled: true, hasForecast: true, claims, projects,
      recovery: { days: { receivables: 5, inventory: 4, payables: 3 }, cash: { receivables: 20, inventory: "10.50", payables: 6 } },
      lenders: { count: 3, monthlySaving: 4.2 }, exits: [{ name: "Hub", months: 1, amount: 30 }, { name: "Yard", months: 5, amount: 9 }],
      allocation: { status: "overdrawn", shortfall: 7 },
    });
    expect(plan.map(row => row.window)).toEqual([...plan].map(row => row.window).sort((a, b) => a - b));
    expect(plan[0]).toEqual({ id: "resolve-conflict", window: 30, owner: "cfo", subject: null, amount: 7, count: null });
    expect(plan).toContainEqual({ id: "reduce-inventory", window: 30, owner: "operations", subject: null, amount: "10.50", count: 4 });
    expect(plan).toContainEqual({ id: "sign-terms", window: 60, owner: "board", subject: null, amount: 4.2, count: 3 });
    expect(plan).toContainEqual({ id: "close-exit", window: 60, owner: "projects", subject: "Hub", amount: 30, count: 1 });
    expect(plan).toContainEqual({ id: "close-exit", window: 90, owner: "projects", subject: "Yard", amount: 9, count: 5 });
    expect(plan).toContainEqual({ id: "fund-proposal", window: 90, owner: "projects", subject: "Line 4", amount: 4, count: null });
    expect(plan).toContainEqual({ id: "hold-proposal", window: 90, owner: "cfo", subject: "Line 9", amount: 9, count: null });
    const advised = claims.review.recommendations.filter(row => row.action === "exit").length;
    expect(advised).toBeGreaterThan(0);
    expect(plan.filter(row => row.id === "review-exit")).toHaveLength(advised);
    expect(steps({ allocation: { status: "below_reserve", shortfall: 1 } })[0]![1]).toBe("resolve-conflict");
  });

  it("leaves out a proposal that was declined for risk rather than for cash", () => {
    const risky = [{ ...proposals[0]!, riskScore: 9 }];
    const claims = claimInvestments(risky, [], limits, position, 5);
    expect(claims.allocation.decisions[0]).toMatchObject({ action: "defer", reasons: ["risk"] });
    expect(claims.waitingProposals).toEqual([]);
    expect(steps({ claims }).map(row => row[1])).toEqual(["test-covenants"]);
  });

  it("holds capex on a deferred project and skips one already marked for exit", () => {
    const risky = [{ ...demoProjects[0]!, riskScore: 9, remainingCapex: 5, decision: "continue" as const }];
    const claims = claimInvestments([], risky, limits, position, 5);
    expect(claims.review.recommendations[0]!.action).toBe("defer");
    expect(steps({ claims, projects: risky })).toContainEqual([30, "hold-capex", risky[0]!.name]);
    expect(steps({ claims, projects: [{ ...risky[0]!, decision: "exit" }] }).map(row => row[1])).toEqual(["test-covenants"]);
  });
});
