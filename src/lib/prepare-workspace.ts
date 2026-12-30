import { z } from "zod";
import type { VerifiedProfile } from "@/db/repository";
import { evaluatePortfolio } from "@/engine/capital";
import { debtMatchesLedger, remainingMonths } from "@/engine/debt";
import { calculateRatios } from "@/engine/ratios";
import { detectRedFlags } from "@/engine/red-flags";

const reportingBasis = z.object({
  scope: z.literal("consolidated"),
  periodStart: z.iso.date(),
  periodEnd: z.iso.date(),
  unit: z.string().min(1),
});

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const observations = z.object({
  currentAssets: amount, currentLiabilities: amount, inventory: amount,
  totalDebt: amount, totalEquity: amount, totalAssets: amount,
  revenue: amount, costOfGoodsSold: amount, ebitda: amount, netIncome: amount,
  interestExpense: amount, operatingCashFlow: amount.nullable(), capex: amount,
});

// Match complete statement sets by period and scale. Never fill gaps from another year.
function annualStatement(profile: VerifiedProfile) {
  const rows = profile.financialStatements.flatMap((row) => {
    const basis = reportingBasis.safeParse(row.lineItemsJson);
    return basis.success && row.isVerified && basis.data.unit === `${profile.company.currency} crore`
      ? [{ ...row, basis: basis.data }] : [];
  });
  const balance = rows.filter((row) => row.statementType === "balance_sheet")
    .sort((a, b) => b.basis.periodEnd.localeCompare(a.basis.periodEnd))[0];
  if (!balance) return null;
  const { periodLabel, basis: { periodStart, periodEnd } } = balance;
  const samePeriod = rows.filter((row) => row.basis.periodStart === periodStart && row.basis.periodEnd === periodEnd);
  if (samePeriod.length !== 3 || samePeriod.some(row => row.periodLabel !== periodLabel)) return null;
  const income = samePeriod.find((row) => row.statementType === "income_statement");
  const cash = samePeriod.find((row) => row.statementType === "cash_flow");
  if (!income || !cash) return null;

  const result = observations.safeParse({
    currentAssets: balance.currentAssets, currentLiabilities: balance.currentLiabilities,
    inventory: balance.inventory, totalDebt: balance.totalDebt, totalEquity: balance.totalEquity,
    totalAssets: balance.totalAssets, revenue: income.revenue,
    costOfGoodsSold: income.lineItemsJson?.costOfGoodsSold,
    ebitda: income.ebitda, netIncome: income.netIncome, interestExpense: income.interestExpense,
    operatingCashFlow: cash.operatingCashFlow, capex: cash.capex,
  });
  if (!result.success) return null;
  return { periodLabel, periodEnd, statement: result.data, statementIds: samePeriod.map(row => row.id) };
}

/** Also used on the latest locked snapshot when committing a debt simulation. */
export function prepareWorkspace(profile: VerifiedProfile) {
  const annual = annualStatement(profile);
  if (!annual || !profile.survivalProfile
    || profile.survivalProfile.weeklyScheduleJson[0]!.weekStart <= annual.periodEnd) return null;
  const { company, projects, covenants } = profile;
  const { statement, periodEnd } = annual;
  const loans = profile.loans.map((loan) => ({
    ...loan, remainingMonths: remainingMonths(periodEnd, loan.maturityDate),
  }));
  if (!debtMatchesLedger(statement, loans) || loans.some((loan) => loan.remainingMonths <= 0)) {
    return null;
  }

  const portfolio = evaluatePortfolio(projects);
  const scorecard = calculateRatios(statement, loans);
  return {
    ...annual, company, projects, loans, covenants, portfolio, scorecard,
    survival: {
      ...profile.survivalProfile,
      revenue: statement.revenue,
      costOfGoodsSold: statement.costOfGoodsSold,
    },
    flags: detectRedFlags(scorecard, portfolio.projects, loans),
  };
}
