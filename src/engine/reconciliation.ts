import { ledgerPrincipal } from "./debt";
import { isMatured } from "./partial";
import type { LoanDTO } from "./ratios";
import { dec, type Numeric } from "./utils";

export type DebtBasis = "balance_sheet" | "loan_ledger";

/** A reviewer's explanation applies only to the two figures it was written against. */
export interface DebtResolution {
  balanceSheetDebt: Numeric;
  loanLedgerDebt: Numeric;
  governs: DebtBasis;
}

export interface DebtPosition {
  status: "unavailable" | "balanced" | "required" | "explained";
  balanceSheetDebt: string | null;
  loanLedgerDebt: string | null;
  unreconciledDebtDifference: string | null;
  governs: DebtBasis;
  governingDebt: string | null;
}

const TOLERANCE = "0.01";
const amount = (value: Numeric) => dec(value).toFixed(2);

/** Keep both figures. The balance sheet governs unless a reviewer selects the ledger. */
export function reconcileDebt(
  reported: Numeric | null, loans: readonly Pick<LoanDTO, "principalOutstanding">[], resolution: DebtResolution | null = null,
): DebtPosition {
  const balanceSheetDebt = reported === null ? null : amount(reported);
  const loanLedgerDebt = loans.length ? ledgerPrincipal(loans) : null;
  if (balanceSheetDebt === null || loanLedgerDebt === null) {
    return {
      status: "unavailable", balanceSheetDebt, loanLedgerDebt, unreconciledDebtDifference: null,
      governs: balanceSheetDebt === null && loanLedgerDebt !== null ? "loan_ledger" : "balance_sheet",
      governingDebt: balanceSheetDebt ?? loanLedgerDebt,
    };
  }
  const difference = dec(balanceSheetDebt).minus(loanLedgerDebt);
  const current = resolution !== null && dec(resolution.balanceSheetDebt).eq(balanceSheetDebt)
    && dec(resolution.loanLedgerDebt).eq(loanLedgerDebt);
  const status = difference.abs().lte(TOLERANCE) ? "balanced" : current ? "explained" : "required";
  const governs = status === "explained" ? resolution!.governs : "balance_sheet";
  return {
    status, balanceSheetDebt, loanLedgerDebt, unreconciledDebtDifference: difference.toFixed(2),
    governs, governingDebt: governs === "loan_ledger" ? loanLedgerDebt : balanceSheetDebt,
  };
}

export type ReviewItem = "balanceSheet" | "incomeStatement" | "cashFlow" | "loanLedger" | "projectLedger" | "cashSchedule";
export interface IntegrityIssue {
  id: string;
  kind: "duplicate" | "period" | "unit" | "interest" | "cash";
  title: string;
  detail: string;
  item: ReviewItem;
}

export interface IntegrityInput {
  unit: string;
  period: { label: string; end: string } | null;
  statements: readonly { item: ReviewItem; name: string; periodLabel: string; unit: string; active: boolean }[];
  loans: readonly (Pick<LoanDTO, "lenderName" | "principalOutstanding" | "interestRatePct"> & { remainingMonths: number | null })[];
  projects: readonly { name: string; initialInvestment: Numeric; remainingCapex: Numeric }[];
  debt: DebtPosition;
  interestExpense: Numeric | null;
  cash: {
    balanceSheet: Numeric | null; previousBalanceSheet: Numeric | null;
    statementOpening: Numeric | null; statementClosing: Numeric | null; schedule: Numeric | null;
  };
  staleScheduleStart: string | null;
}

// Punctuation, case and spacing vary between ledgers for the same counterparty.
const normalize = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

function repeated<Row>(rows: readonly Row[], key: (row: Row) => string) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) groups.set(key(row), [...groups.get(key(row)) ?? [], row]);
  return [...groups.values()].filter(group => group.length > 1);
}

/** Non-blocking checks. Each issue names the record to review and never changes a figure. */
export function checkIntegrity(input: IntegrityInput): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  const add = (kind: IntegrityIssue["kind"], item: ReviewItem, title: string, detail: string) =>
    issues.push({ id: kind + "-" + issues.length, kind, item, title, detail });
  const { period, debt, cash, loans } = input;

  for (const group of repeated(loans, row => normalize(row.lenderName) + "|" + amount(row.principalOutstanding))) {
    add("duplicate", "loanLedger", "Possible duplicate loan",
      group.length + " facilities from " + group[0]!.lenderName + " each have " + amount(group[0]!.principalOutstanding) + " Cr outstanding.");
  }
  for (const group of repeated(input.projects, row =>
    [normalize(row.name), amount(row.initialInvestment), amount(row.remainingCapex)].join("|"))) {
    add("duplicate", "projectLedger", "Possible duplicate project",
      group.map(row => row.name).join(", ") + " have the same investment and remaining capex.");
  }

  // A statement type with a row in the active period supersedes its earlier years.
  const active = new Set(input.statements.filter(row => row.active).map(row => row.item));
  const reported = new Set<ReviewItem>();
  for (const row of input.statements) {
    if (row.unit !== input.unit) {
      add("unit", row.item, "Unit mismatch", row.name + " " + row.periodLabel + " uses " + row.unit
        + ". Figures must be in " + input.unit + " before they enter the analysis.");
    } else if (period && !active.has(row.item) && !reported.has(row.item)) {
      reported.add(row.item);
      add("period", row.item, "Reporting period mismatch", row.name + " is verified for " + row.periodLabel
        + ". The active period is " + period.label + ".");
    }
  }
  if (period) {
    const matured = loans.filter(isMatured);
    if (matured.length) {
      add("period", "loanLedger", "Loan ledger predates the close", matured.map(row => row.lenderName).join(", ")
        + " matured on or before " + period.end + " with principal outstanding. Update the ledger, using zero for repaid loans.");
    }
    if (input.staleScheduleStart) {
      add("period", "cashSchedule", "Cash schedule needs renewal", "The schedule starts " + input.staleScheduleStart
        + ". The " + period.label + " period closed on " + period.end + ".");
    }
  }

  const { balanceSheetDebt, loanLedgerDebt } = debt;
  if (balanceSheetDebt !== null && loanLedgerDebt !== null && dec(balanceSheetDebt).gt(0) && dec(loanLedgerDebt).gt(0)) {
    // One crore is 100 lakh. A gap near that factor suggests one ledger used the other scale.
    const larger = dec(loanLedgerDebt).gt(balanceSheetDebt);
    const scale = larger ? dec(loanLedgerDebt).div(balanceSheetDebt) : dec(balanceSheetDebt).div(loanLedgerDebt);
    if (scale.gte(90) && scale.lte(110)) {
      add("unit", larger ? "loanLedger" : "balanceSheet", "Possible lakh and crore mix-up",
        "The " + (larger ? "loan ledger" : "balance sheet") + " debt is about 100 times the other figure. Check that both use " + input.unit + ".");
    }
  }

  if (input.interestExpense !== null && loans.length) {
    const reportedInterest = dec(input.interestExpense);
    const implied = loans.reduce((sum, row) => sum.plus(dec(row.principalOutstanding).mul(row.interestRatePct)), dec(0)).div(100);
    // Balances move during the year. Only question a gap wider than a quarter of the ledger run rate.
    if (reportedInterest.minus(implied).abs().gt(implied.div(4))) {
      add("interest", "loanLedger", "Interest does not match the loan ledger", "Reported interest is " + amount(reportedInterest)
        + " Cr. Closing balances and rates in the ledger imply " + amount(implied) + " Cr a year.");
    }
  }

  function compare(item: ReviewItem, title: string, labels: [string, string], left: Numeric | null, right: Numeric | null) {
    if (left === null || right === null || dec(left).minus(right).abs().lte(TOLERANCE)) return;
    add("cash", item, title, labels[0] + " " + amount(left) + " Cr. " + labels[1] + " " + amount(right) + " Cr.");
  }
  compare("cashFlow", "Closing cash does not match", ["Cash flow statement closes at", "Balance sheet shows"],
    cash.statementClosing, cash.balanceSheet);
  compare("cashFlow", "Opening cash does not match", ["Cash flow statement opens at", "The prior balance sheet closed at"],
    cash.statementOpening, cash.previousBalanceSheet);
  compare("cashSchedule", "Schedule opening cash does not match", ["The 13-week schedule opens at", "Balance sheet shows"],
    cash.schedule, cash.balanceSheet);
  return issues;
}
