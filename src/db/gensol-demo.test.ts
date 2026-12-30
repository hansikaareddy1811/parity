import { ok } from "node:assert/strict";
import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { gensolDemo } from "@/db/gensol-demo";
import type { FinancialStatement } from "@/db/schema";

const { financialStatements, survivalProfiles, projects, loans, covenants } = gensolDemo;

function statement(type: FinancialStatement["statementType"]): FinancialStatement {
  const row = financialStatements.find((item) => item.statementType === type);
  ok(row, `Missing ${type}`);
  return row;
}

function amount(value: unknown) {
  ok(typeof value === "string", "Expected a decimal string in the demo fixture");
  return new Decimal(value);
}

describe("Sample EV & Solar Co. (Demo)", () => {
  it("contains one verified, consolidated FY25 statement set in INR crores", () => {
    expect(gensolDemo.companies).toMatchObject([{
      slug: "gensol-demo",
      name: "Sample EV & Solar Co. (Demo)",
      industry: "EV Mobility & Solar EPC",
      currency: "INR",
      isDemo: true,
      painPoints: ["high_debt", "loan_repayment_stress", "cash_crunch", "asset_sales"],
    }]);
    expect(financialStatements).toHaveLength(3);
    for (const row of financialStatements) {
      expect(row).toMatchObject({
        periodLabel: "FY25",
        isVerified: true,
        lineItemsJson: { unit: "INR crore", scope: "consolidated" },
      });
    }
    const balance = statement("balance_sheet");
    const cash = statement("cash_flow");
    expect(amount(balance.currentAssets).div(amount(balance.currentLiabilities)).toString()).toBe("0.88");
    expect(amount(balance.totalDebt).div(amount(balance.totalEquity)).toString()).toBe("3.25");
    expect(amount(cash.operatingCashFlow).minus(amount(cash.capex)).toString()).toBe("-115");
  });

  it("starts from the verified cash balance and first runs out in week 9", () => {
    expect(survivalProfiles).toHaveLength(1);
    const [profile] = survivalProfiles;
    ok(profile);
    expect(profile).toMatchObject({
      startingCash: "18.50", receivablesDays: 92, inventoryDays: 65, payablesDays: 48,
    });
    expect(profile.startingCash).toBe(statement("balance_sheet").cashAndEquivalents);
    expect(profile.weeklyScheduleJson).toHaveLength(13);
    const monthlyPayments = Decimal.sum(...loans.map((loan) => loan.monthlyRepayment));
    const scheduled = Decimal.sum(...profile.weeklyScheduleJson.map((row) => row.debtService));
    expect(scheduled.eq(monthlyPayments.mul(3))).toBe(true);
    let cash = amount(profile.startingCash);
    const closingCash = profile.weeklyScheduleJson.map((row, index) => {
      expect(row.week).toBe(index + 1);
      expect(row.weekStart).toBe(new Date(Date.UTC(2025, 3, 1 + index * 7)).toISOString().slice(0, 10));
      cash = cash.plus(row.inflows).minus(row.operatingOutflows).minus(row.debtService);
      return cash;
    });
    expect(closingCash.findIndex((balance) => balance.lte(0)) + 1).toBe(9);
    expect(closingCash[8]?.toFixed(2)).toBe("-1.20");
  });

  it("has two projects meeting target and three potential divestments", () => {
    expect(projects).toHaveLength(5);
    const revenue = Decimal.sum(...projects.map((project) => project.annualRevenue));
    expect(revenue.toFixed(2)).toBe(statement("income_statement").revenue);
    const belowTarget = projects.filter((p) => amount(p.actualReturnPct).lt(p.expectedReturnPct));
    expect(belowTarget).toHaveLength(3);
    for (const project of belowTarget) {
      expect(amount(project.liquidationValue).gt(0)).toBe(true);
    }
  });

  it("reconciles four verified loans and their security and rate terms", () => {
    expect(loans).toHaveLength(4);
    expect(new Set(loans.map((loan) => loan.isSecured))).toEqual(new Set([true, false]));
    for (const loan of loans) {
      expect(loan.isVerified).toBe(true);
      const rate = amount(loan.interestRatePct);
      expect(rate.gte("11.5") && rate.lte("14.5")).toBe(true);
      if (loan.isSecured) expect(loan.collateralDesc).toBeTruthy();
    }
    const principal = Decimal.sum(...loans.map((loan) => loan.principalOutstanding));
    expect(principal.toFixed(2)).toBe(statement("balance_sheet").totalDebt);
  });

  it("shows DSCR and leverage breaches, with interest coverage just above its floor", () => {
    expect(covenants).toHaveLength(4);
    expect(new Set(covenants.map((c) => c.loanId))).toEqual(new Set(loans.map((loan) => loan.id)));
    const terms = covenants.map((c) => [c.metric, c.operator, amount(c.thresholdValue).toString()]);
    expect(terms).toEqual(expect.arrayContaining([
      ["DSCR", "GTE", "1.25"],
      ["DEBT_TO_EQUITY", "LTE", "3"],
      ["CURRENT_RATIO", "GTE", "1"],
      ["INTEREST_COVERAGE", "GTE", "1.1"],
    ]));
    const flows = statement("cash_flow").lineItemsJson;
    const service = amount(flows?.scheduledPrincipal).plus(amount(flows?.cashInterestDue));
    expect(amount(flows?.cfads).div(service).lt("1.25")).toBe(true);
    const income = statement("income_statement");
    expect(amount(income.lineItemsJson?.ebit).div(amount(income.interestExpense)).toString()).toBe("1.15");
  });
});
