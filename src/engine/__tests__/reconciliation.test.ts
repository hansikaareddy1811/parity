import { describe, expect, it } from "vitest";
import { checkIntegrity, reconcileDebt, type IntegrityInput } from "../reconciliation";

const loan = (principalOutstanding: string, lenderName = "North Bank", remainingMonths: number | null = 24) =>
  ({ lenderName, principalOutstanding, interestRatePct: "10", remainingMonths });

describe("reconcileDebt", () => {
  it("keeps both figures and reports a signed difference", () => {
    const short = reconcileDebt("1300.00", [loan("1200"), loan("55")]);
    expect(short).toEqual({
      status: "required", balanceSheetDebt: "1300.00", loanLedgerDebt: "1255.00", unreconciledDebtDifference: "45.00",
      governs: "balance_sheet", governingDebt: "1300.00",
    });
    expect(reconcileDebt("1300", [loan("1355")]).unreconciledDebtDifference).toBe("-55.00");
  });

  it.each([["100.00", "balanced"], ["100.01", "balanced"], ["99.99", "balanced"], ["100.02", "required"]])(
    "compares %s with a 100.00 ledger as %s", (reported, status) => {
      expect(reconcileDebt(reported, [loan("100")]).status).toBe(status);
    });

  it("stays exact beyond the safe number range", () => {
    expect(reconcileDebt("9007199254740993.02", [loan("9007199254740992.99")]).unreconciledDebtDifference).toBe("0.03");
  });

  it("does not claim a comparison when either side is missing", () => {
    expect(reconcileDebt("90", [])).toMatchObject({ status: "unavailable", governs: "balance_sheet", governingDebt: "90.00", unreconciledDebtDifference: null });
    expect(reconcileDebt(null, [loan("90")])).toMatchObject({ status: "unavailable", governs: "loan_ledger", governingDebt: "90.00" });
    expect(reconcileDebt(null, [])).toMatchObject({ status: "unavailable", governs: "balance_sheet", governingDebt: null });
  });

  it("applies an explanation only to the figures it was recorded against", () => {
    const resolution = { balanceSheetDebt: "100.00", loanLedgerDebt: "80.00", governs: "loan_ledger" as const };
    expect(reconcileDebt("100", [loan("80")], resolution)).toMatchObject({ status: "explained", governs: "loan_ledger", governingDebt: "80.00" });
    expect(reconcileDebt("100", [loan("80")], { ...resolution, governs: "balance_sheet" })).toMatchObject({ status: "explained", governingDebt: "100.00" });
    expect(reconcileDebt("101", [loan("80")], resolution)).toMatchObject({ status: "required", governs: "balance_sheet", governingDebt: "101.00" });
    expect(reconcileDebt("100", [loan("81")], resolution)).toMatchObject({ status: "required", governingDebt: "100.00" });
    expect(reconcileDebt("80", [loan("80")], resolution)).toMatchObject({ status: "balanced", governs: "balance_sheet" });
  });
});

describe("checkIntegrity", () => {
  const loans = [loan("60"), loan("40", "South Bank")];
  const statement = (item: "balanceSheet" | "incomeStatement" | "cashFlow", changes = {}) =>
    ({ item, name: item, periodLabel: "FY25", unit: "INR crore", active: true, ...changes });
  const clean: IntegrityInput = {
    unit: "INR crore", period: { label: "FY25", end: "2025-03-31" },
    statements: [statement("balanceSheet"), statement("incomeStatement"), statement("cashFlow")],
    loans, projects: [{ name: "Solar One", initialInvestment: "50", remainingCapex: "10" }],
    debt: reconcileDebt("100", loans), interestExpense: "10",
    cash: { balanceSheet: "20", previousBalanceSheet: "15", statementOpening: "15", statementClosing: "20.01", schedule: "20" },
    staleScheduleStart: null,
  };
  const found = (changes: Partial<IntegrityInput>) => checkIntegrity({ ...clean, ...changes });

  it("returns nothing for consistent records or an empty profile", () => {
    expect(checkIntegrity(clean)).toEqual([]);
    expect(checkIntegrity({
      ...clean, period: null, statements: [], loans: [], projects: [], debt: reconcileDebt(null, []), interestExpense: null,
      cash: { balanceSheet: null, previousBalanceSheet: null, statementOpening: null, statementClosing: null, schedule: null },
    })).toEqual([]);
  });

  it("flags one lender with an identical principal despite case and punctuation", () => {
    const rows = [loan("60"), loan("60.00", "NORTH-BANK "), loan("60", "South Bank"), loan("61")];
    expect(found({ loans: rows, debt: reconcileDebt(null, rows), interestExpense: null })).toMatchObject([
      { kind: "duplicate", item: "loanLedger", detail: "2 facilities from North Bank each have 60.00 Cr outstanding." },
    ]);
  });

  it("flags one project with identical investment and capex", () => {
    const project = clean.projects[0]!;
    expect(found({ projects: [project, { ...project, name: "solar one" }, { ...project, name: "Solar Two" }, { ...project, remainingCapex: "11" }] }))
      .toMatchObject([{ kind: "duplicate", item: "projectLedger", detail: "Solar One, solar one have the same investment and remaining capex." }]);
  });

  it("names the statement outside the active period once and ignores superseded years", () => {
    const issues = found({ statements: [
      statement("balanceSheet"), statement("balanceSheet", { periodLabel: "FY24", active: false }),
      statement("incomeStatement", { periodLabel: "FY24", active: false }), statement("incomeStatement", { periodLabel: "FY23", active: false }),
    ] });
    expect(issues).toMatchObject([{ kind: "period", item: "incomeStatement", detail: "incomeStatement is verified for FY24. The active period is FY25." }]);
  });

  it("flags statements in lakh and debt totals a hundred times apart", () => {
    expect(found({ statements: [statement("balanceSheet", { unit: "INR lakh", active: false })] }))
      .toMatchObject([{ kind: "unit", item: "balanceSheet" }]);
    expect(found({ debt: reconcileDebt("1", loans) })).toMatchObject([{ kind: "unit", item: "loanLedger" }]);
    expect(found({ debt: reconcileDebt("10000", loans) })).toMatchObject([{ kind: "unit", item: "balanceSheet" }]);
    expect(found({ debt: reconcileDebt("0", loans) })).toEqual([]);
    expect(found({ debt: reconcileDebt("8900", loans) })).toEqual([]);
    expect(found({ debt: reconcileDebt("11100", loans) })).toEqual([]);
  });

  it("flags matured balances and a schedule that starts before the close", () => {
    const rows = [loan("60"), loan("40", "South Bank", 0)];
    expect(found({ loans: rows, staleScheduleStart: "2025-03-31" })).toMatchObject([
      { kind: "period", item: "loanLedger", detail: expect.stringContaining("South Bank matured on or before 2025-03-31") },
      { kind: "period", item: "cashSchedule", detail: expect.stringContaining("starts 2025-03-31") },
    ]);
  });

  it("questions interest more than a quarter away from the ledger run rate", () => {
    expect(found({ interestExpense: "12.50" })).toEqual([]);
    expect(found({ interestExpense: "7.50" })).toEqual([]);
    expect(found({ interestExpense: "12.51" })).toMatchObject([{ kind: "interest", detail: "Reported interest is 12.51 Cr. Closing balances and rates in the ledger imply 10.00 Cr a year." }]);
    expect(found({ interestExpense: "0" })).toMatchObject([{ kind: "interest" }]);
  });

  it("compares opening, closing and scheduled cash separately with unique ids", () => {
    const issues = found({ cash: { ...clean.cash, statementOpening: "15.02", statementClosing: "19", schedule: "22" } });
    expect(issues.map(row => [row.kind, row.item])).toEqual([["cash", "cashFlow"], ["cash", "cashFlow"], ["cash", "cashSchedule"]]);
    expect(issues[0]!.detail).toBe("Cash flow statement closes at 19.00 Cr. Balance sheet shows 20.00 Cr.");
    expect(new Set(issues.map(row => row.id)).size).toBe(3);
  });
});
