import { z } from "zod";
import type { VerifiedProfile } from "@/db/repository";
import type { FinancialStatement } from "@/db/schema";
import { evaluatePortfolio } from "@/engine/capital";
import { remainingMonths } from "@/engine/debt";
import { assessHealth, canRestructure, profileCompleteness, type PartialStatementDTO } from "@/engine/partial";
import type { HealthScorecard } from "@/engine/ratios";
import { checkIntegrity, reconcileDebt, type DebtPosition } from "@/engine/reconciliation";
import { detectRedFlags } from "@/engine/red-flags";
import type { TrendPeriodInput } from "@/engine/trends";
import { dec } from "@/engine/utils";
import type { ProfileItem, Readiness } from "./readiness";

const reportingBasis = z.object({
  scope: z.literal("consolidated"),
  periodStart: z.iso.date(),
  periodEnd: z.iso.date(),
  unit: z.string().min(1),
});

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const balanceInputs = z.object({
  currentAssets: amount, currentLiabilities: amount, inventory: amount,
  totalDebt: amount, totalEquity: amount, totalAssets: amount,
});
const incomeInputs = z.object({
  revenue: amount, costOfGoodsSold: amount, ebitda: amount, netIncome: amount, interestExpense: amount,
});
const cashInputs = z.object({ operatingCashFlow: amount.nullable(), capex: amount });

export const debtReconciliation = z.object({
  balanceSheetDebt: amount, loanLedgerDebt: amount, governs: z.enum(["balance_sheet", "loan_ledger"]),
  note: z.string(), resolvedAt: z.iso.datetime({ offset: true }),
});

type StatementType = FinancialStatement["statementType"];
const statementItems = {
  balance_sheet: ["balanceSheet", "Balance sheet"],
  income_statement: ["incomeStatement", "Income statement"],
  cash_flow: ["cashFlow", "Cash flow statement"],
} as const satisfies Record<StatementType, readonly [ProfileItem, string]>;

type Statement = { [Field in keyof PartialStatementDTO]: string | null };
const missing: Statement = {
  currentAssets: null, currentLiabilities: null, inventory: null, totalDebt: null, totalEquity: null, totalAssets: null,
  revenue: null, costOfGoodsSold: null, ebitda: null, netIncome: null, interestExpense: null,
  operatingCashFlow: null, capex: null,
};

type Row = FinancialStatement & { basis: z.infer<typeof reportingBasis> };

// Records that share one period. A record with a missing input stays out of the statement.
function readStatements(current: Row[]) {
  const pick = (type: StatementType) => current.find(row => row.statementType === type);
  const balance = pick("balance_sheet");
  const income = pick("income_statement");
  const cash = pick("cash_flow");
  const inputs = {
    balance: balanceInputs.safeParse(balance).data,
    income: incomeInputs.safeParse(income && { ...income, costOfGoodsSold: income.lineItemsJson?.costOfGoodsSold }).data,
    cash: cashInputs.safeParse(cash).data,
  };
  const statement: Statement = { ...missing, ...inputs.balance, ...inputs.income, ...inputs.cash };
  return { balance, income, cash, inputs, statement };
}

const samePeriod = (a: Row, b: Row) => a.periodLabel === b.periodLabel
  && a.basis.periodStart === b.basis.periodStart && a.basis.periodEnd === b.basis.periodEnd;

/** A verified close with the record behind each statement, so a historical figure keeps its citation. */
export type HistoryPeriod = TrendPeriodInput & {
  statement: Statement;
  records: Partial<Record<StatementType, string>>;
};

// The newest verified period is active. Match by dates, label and scale, and
// never fill a gap from another year.
function activeStatements(profile: VerifiedProfile) {
  const unit = `${profile.company.currency} crore`;
  const rows = profile.financialStatements.flatMap(row => {
    const basis = reportingBasis.safeParse(row.lineItemsJson);
    return basis.success && row.isVerified ? [{ ...row, basis: basis.data }] : [];
  }).sort((a, b) => b.basis.periodEnd.localeCompare(a.basis.periodEnd)
    || Number(b.statementType === "balance_sheet") - Number(a.statementType === "balance_sheet"));
  const usable = rows.filter(row => row.basis.unit === unit);
  const newest = usable[0];
  const current = usable.filter(row => newest && samePeriod(row, newest));
  const { balance, cash, inputs, statement } = readStatements(current);
  return {
    unit, rows, usable, current, balance, cash, inputs, statement,
    previous: usable.find(row => row.statementType === "balance_sheet"
      && newest && row.basis.periodEnd < newest.basis.periodStart),
    period: newest ? { label: newest.periodLabel, end: newest.basis.periodEnd } : null,
  };
}

/** Every verified period, oldest first. The loan ledger is a snapshot of the active close. */
function readHistory(usable: Row[], active: Row[], ledger: PreparedLoan[], debt: DebtPosition): HistoryPeriod[] {
  const periods: Row[][] = [];
  for (const row of usable) {
    const group = periods.find(rows => samePeriod(rows[0]!, row));
    if (group) group.push(row);
    else periods.push([row]);
  }
  return periods.map(rows => {
    const [first] = rows;
    const isActive = active.includes(first!);
    const { inputs, statement } = readStatements(rows);
    const debtFree = statement.totalDebt !== null && dec(statement.totalDebt).isZero();
    return {
      label: first!.periodLabel, periodStart: first!.basis.periodStart, periodEnd: first!.basis.periodEnd, statement,
      governingDebt: isActive && debt.governs === "loan_ledger" ? debt.governingDebt : null,
      // A year without debt had no repayments to cover, whatever the current ledger holds.
      loans: debtFree && !(isActive && ledger.length) ? [] : ledger.length ? ledger.map(
        ({ id, lenderName, principalOutstanding, interestRatePct, monthlyRepayment, remainingMonths }) =>
          ({ id, lenderName, principalOutstanding, interestRatePct, monthlyRepayment, remainingMonths })) : null,
      repaymentBasis: isActive ? "period" as const : "current" as const,
      records: Object.fromEntries(rows.filter(row => ({
        balance_sheet: inputs.balance, income_statement: inputs.income, cash_flow: inputs.cash,
      })[row.statementType]).map(row => [row.statementType, row.id])),
    };
  }).reverse();
}

type PreparedLoan = VerifiedProfile["loans"][number] & { remainingMonths: number | null };

/** Prepare every module that has verified inputs. Each one opens independently. */
export function prepareProfile(profile: VerifiedProfile) {
  const { company, projects, covenants, survivalProfile: schedule } = profile;
  const { unit, rows, usable, current, balance, cash, inputs, statement, previous, period } = activeStatements(profile);
  const loans = profile.loans.map(loan => ({
    ...loan, remainingMonths: period ? remainingMonths(period.end, loan.maturityDate) : null,
  }));
  const resolution = debtReconciliation.safeParse(balance?.lineItemsJson?.debtReconciliation).data ?? null;
  const debt = reconcileDebt(statement.totalDebt, profile.loans, resolution);
  const history = readHistory(usable, current, loans, debt);
  // The stored balance sheet keeps its figure. Only a recorded decision changes the basis for ratios.
  if (statement.totalDebt !== null && debt.governs === "loan_ledger") statement.totalDebt = debt.governingDebt;

  const debtFree = inputs.balance !== undefined && dec(inputs.balance.totalDebt).isZero();
  const scheduleStart = schedule?.weeklyScheduleJson[0]?.weekStart ?? null;
  const stale = scheduleStart !== null && period !== null && scheduleStart <= period.end;
  const readiness: Readiness = {
    balanceSheet: inputs.balance ? "verified" : "missing",
    incomeStatement: inputs.income ? "verified" : "missing",
    cashFlow: inputs.cash ? "verified" : "missing",
    loanLedger: loans.length ? "verified" : debtFree ? "not_required" : "missing",
    projectLedger: projects.length ? "verified" : "missing",
    cashSchedule: !schedule ? "missing" : stale ? "renewal" : "verified",
  };

  const portfolio = evaluatePortfolio(projects);
  const scorecard = assessHealth(statement, readiness.loanLedger === "missing" ? null : loans);
  const line = (row: typeof cash, field: string) => amount.safeParse(row?.lineItemsJson?.[field]).data ?? null;
  const issues = checkIntegrity({
    unit, period, loans, projects, debt, interestExpense: statement.interestExpense,
    statements: rows.map(row => ({
      item: statementItems[row.statementType][0], name: statementItems[row.statementType][1],
      periodLabel: row.periodLabel, unit: row.basis.unit, active: current.includes(row),
    })),
    cash: {
      balanceSheet: balance?.cashAndEquivalents ?? null, previousBalanceSheet: previous?.cashAndEquivalents ?? null,
      statementOpening: line(cash, "openingCash"), statementClosing: line(cash, "closingCash"),
      schedule: schedule && !stale ? schedule.startingCash : null,
    },
    staleScheduleStart: stale ? scheduleStart : null,
  });
  return {
    company, projects, loans, covenants, portfolio, scorecard, statement, readiness, issues, schedule, history,
    periodLabel: period?.label ?? null, periodEnd: period?.end ?? null,
    statementIds: current.filter(row => readiness[statementItems[row.statementType][0]] === "verified").map(row => row.id),
    completeness: profileCompleteness(Object.values(readiness)),
    debtPosition: { ...debt, explanation: debt.status === "explained" ? resolution : null },
    closingCash: balance?.cashAndEquivalents ?? null,
    // Trade balances are optional in a balance sheet. They set the working-capital days of a prefilled forecast.
    trade: {
      accountsReceivable: balance?.accountsReceivable ?? null, inventory: balance?.inventory ?? null, accountsPayable: balance?.accountsPayable ?? null,
    },
    // Without an income statement the working capital levers stay locked at zero days,
    // so neither placeholder can reach a result.
    survival: schedule && !stale ? {
      ...schedule, revenue: inputs.income?.revenue ?? "0", costOfGoodsSold: inputs.income?.costOfGoodsSold ?? "0",
      workingCapital: Boolean(inputs.income),
    } : null,
    flags: detectRedFlags(scorecard, portfolio.projects, loans),
  };
}

export type PreparedProfile = ReturnType<typeof prepareProfile>;
export type CompleteWorkspace = PreparedProfile & {
  periodLabel: string;
  periodEnd: string;
  statement: { [Field in keyof PartialStatementDTO]: Field extends "operatingCashFlow" ? string | null : string };
  scorecard: HealthScorecard;
  survival: NonNullable<PreparedProfile["survival"]>;
  loans: (PreparedProfile["loans"][number] & { remainingMonths: number })[];
};

function complete(workspace: PreparedProfile): workspace is CompleteWorkspace {
  const { readiness, loans } = workspace;
  return readiness.balanceSheet === "verified" && readiness.incomeStatement === "verified"
    && readiness.cashFlow === "verified" && readiness.cashSchedule === "verified"
    && readiness.loanLedger !== "missing" && canRestructure(loans);
}

/** All statements, a current schedule and a usable loan ledger. The sandbox requires every input. */
export function prepareWorkspace(profile: VerifiedProfile) {
  const workspace = prepareProfile(profile);
  return complete(workspace) ? workspace : null;
}
