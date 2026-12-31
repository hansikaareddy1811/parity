import { describe, expect, it } from "vitest";
import type { VerifiedProfile } from "@/db/repository";
import { reconcileDebt } from "@/engine/reconciliation";
import { railReadings } from "@/lib/datum-rail";
import { simulateAvailableDebt } from "@/engine/partial";
import { workspaceTurnaround } from "@/lib/turnaround";
import { reportSections } from "@/reports/sections";
import { answerQuestion } from "@/ai/copilot";
import { open, records } from "./setup/company";

const full = records();
const none = { financialStatements: [], survivalProfile: null, projects: [], loans: [], covenants: [] };
const statements = (...types: string[]) => full.financialStatements.filter(row => types.includes(row.statementType));
const unchanged = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

// The capital section explains what "an undefined return" means. Any other "undefined" is a missing input.
const missingNumber = /NaN|Infinity|\bundefined\b(?! return)/;

/** Every combination of the six verified records. */
const combinations = Array.from({ length: 64 }, (_, mask): [string, Partial<VerifiedProfile>, number] => {
  const has = (bit: number) => Boolean(mask & 1 << bit);
  const names = ["balance sheet", "income statement", "cash flow", "loans", "projects", "cash schedule"].filter((_, bit) => has(bit));
  return [names.join(" + ") || "no records", {
    financialStatements: statements(...["balance_sheet", "income_statement", "cash_flow"].filter((_, bit) => has(bit))),
    loans: has(3) ? full.loans : [], covenants: has(3) ? full.covenants : [], projects: has(4) ? full.projects : [],
    survivalProfile: has(5) ? full.survivalProfile : null,
  }, names.length];
});

describe("incomplete profiles across all six modules", () => {
  it.each(combinations)("opens with %s", async (_, part, count) => {
    const data = open({ ...full, ...none, ...part });
    expect(data.completeness).toMatchObject({ completed: count, total: 6 });

    // 01 RADAR: a pillar has a verdict only when each of its records is verified.
    const debt = simulateAvailableDebt(data.loans, data.covenants, data.statement, unchanged);
    const readings = railReadings(data.scorecard, data.statement, debt, 0, { readiness: data.readiness, totalDebt: data.statement.totalDebt });
    for (const pillar of readings) expect(pillar.status === null, pillar.id).toBe(pillar.needs.some(need => !need.ready));

    // 02 SURVIVAL, 03 CAPITAL and 04 DEBT LAB share one plan. Nothing is claimed, so nothing conflicts.
    const view = workspaceTurnaround(data);
    expect(view.hasPlan).toBe(false);
    expect(view.allocation.status).toBe(data.closingCash === null ? "unverified" : "clear");
    expect(data.survival === null).toBe(data.readiness.cashSchedule !== "verified");
    expect(data.portfolio.projects).toHaveLength(data.projects.length);
    expect(debt.allocations).toHaveLength(data.loans.length);

    // 05 DOSSIER: every section is present and no missing input reaches the page as a number.
    const report = reportSections(data, "baseline", "Verified baseline");
    expect(report.sections).toHaveLength(8);
    expect(JSON.stringify(report)).not.toMatch(missingNumber);

    const answer = (await answerQuestion(data, "What are my biggest financial risks?", new AbortController().signal, null, [])).join("\n");
    expect(answer).not.toMatch(missingNumber);
  });
});

describe("balance sheet debt against the loan ledger", () => {
  const [first, ...rest] = full.loans;
  const loans = [{ ...first!, principalOutstanding: "555.00" }, ...rest];

  it("discloses both totals and the exact gap in 01, 04 and 05 until someone explains it", () => {
    const data = open({ ...full, loans });
    expect(data.debtPosition).toMatchObject({
      status: "required", balanceSheetDebt: "1300.00", loanLedgerDebt: "1255.00", unreconciledDebtDifference: "45.00", governingDebt: "1300.00",
    });
    // The ratios still use the printed balance sheet figure.
    expect(data.scorecard.ratios.debtToEquity).toBe(3.25);
    const report = JSON.stringify(reportSections(data, "baseline", "Verified baseline"));
    expect(report).toContain("has not been reconciled");
  });

  it("lets a reviewer's choice stand only while both figures are the ones they saw", () => {
    const choice = { balanceSheetDebt: "1300.00", loanLedgerDebt: "1255.00", governs: "loan_ledger" as const };
    expect(reconcileDebt("1300.00", loans, choice)).toMatchObject({ status: "explained", governingDebt: "1255.00", unreconciledDebtDifference: "45.00" });
    expect(reconcileDebt("1310.00", loans, choice)).toMatchObject({ status: "required", governs: "balance_sheet", governingDebt: "1310.00" });
  });

  it("accepts a rounding difference of one lakh and nothing larger", () => {
    const at = (principalOutstanding: string) => reconcileDebt("100.00", [{ principalOutstanding }]).status;
    expect([at("100.01"), at("99.99"), at("100.02")]).toEqual(["balanced", "balanced", "required"]);
  });
});
