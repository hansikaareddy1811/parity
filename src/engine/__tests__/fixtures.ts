import { gensolDemo } from "@/fixtures/gensol";
import type { FinancialStatementDTO, LoanDTO } from "../ratios";

const statements = gensolDemo.financialStatements.filter((row) => row.isVerified);
const balance = statements.find((row) => row.statementType === "balance_sheet");
const income = statements.find((row) => row.statementType === "income_statement");
const cash = statements.find((row) => row.statementType === "cash_flow");
if (!balance || !income || !cash) throw new Error("Incomplete FY25 fixture");

export const demoStatement: FinancialStatementDTO = {
  currentAssets: balance.currentAssets,
  currentLiabilities: balance.currentLiabilities,
  inventory: balance.inventory,
  totalDebt: balance.totalDebt,
  totalEquity: balance.totalEquity,
  totalAssets: balance.totalAssets,
  revenue: income.revenue,
  costOfGoodsSold: income.lineItemsJson.costOfGoodsSold,
  ebitda: income.ebitda,
  netIncome: income.netIncome,
  interestExpense: income.interestExpense,
  operatingCashFlow: cash.operatingCashFlow,
  capex: cash.capex,
};

// Monthly installments remaining at the 31 March 2025 statement date.
const terms = new Map([["2032-03-07", 84], ["2030-03-14", 60], ["2029-03-21", 48], ["2028-03-28", 36]]);
export const demoLoans: LoanDTO[] = gensolDemo.loans.filter((loan) => loan.isVerified).map((loan) => ({
  ...loan, remainingMonths: terms.get(loan.maturityDate)!,
}));
export const demoCovenants = gensolDemo.covenants;
export const demoProjects = gensolDemo.projects;
export const demoSurvival = {
  ...gensolDemo.survivalProfiles[0]!,
  revenue: demoStatement.revenue,
  costOfGoodsSold: demoStatement.costOfGoodsSold,
};

export const healthyStatement: FinancialStatementDTO = {
  currentAssets: "360", currentLiabilities: "180", inventory: "90",
  totalDebt: "240", totalEquity: "600", totalAssets: "1000",
  revenue: "1500", costOfGoodsSold: "900", ebitda: "300",
  netIncome: "120", interestExpense: "24", operatingCashFlow: "180", capex: "60",
};
export const healthyLoans: LoanDTO[] = [{
  id: "term", lenderName: "Term lender", principalOutstanding: "240",
  interestRatePct: "10", monthlyRepayment: "10", remainingMonths: 27,
}];
