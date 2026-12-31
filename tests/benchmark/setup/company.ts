import { randomUUID } from "node:crypto";
import type { VerifiedProfile } from "@/db/repository";
import type { DatabaseRows, FinancialStatement } from "@/db/schema";
import { gensolDemo } from "@/fixtures/gensol";
import { planningData, type Workspace } from "@/lib/workspace";

type Row = Workspace["scenarios"][number];

/** The synthetic FY25 company as a private workspace. */
export function records(change?: (db: DatabaseRows) => void): VerifiedProfile {
  const db: DatabaseRows = structuredClone(gensolDemo);
  db.companies[0]!.isDemo = false;
  change?.(db);
  return {
    company: db.companies[0]!, survivalProfile: db.survivalProfiles[0] ?? null, financialStatements: db.financialStatements,
    projects: db.projects, loans: db.loans, covenants: db.covenants,
  };
}

export function open(profile: VerifiedProfile, scenarios: Row[] = []): Workspace {
  return {
    ...planningData(profile, scenarios), financialStatements: profile.financialStatements,
    documents: [], companies: [], sources: {}, lastConfirmation: undefined,
  };
}

/** The same company one year earlier, on its own rows. */
export function priorYear(): FinancialStatement[] {
  const figures = {
    revenue: "1350.00", ebitda: "254.00", netIncome: "26.00", interestExpense: "132.00", totalDebt: "1034.00", totalEquity: "382.00",
    operatingCashFlow: "216.00", capex: "296.00",
  };
  return structuredClone(gensolDemo.financialStatements as FinancialStatement[]).map(row => ({
    ...row, id: randomUUID(), periodLabel: "FY24",
    ...Object.fromEntries(Object.entries(figures).filter(([key]) => row[key as keyof typeof row] != null)),
    lineItemsJson: { ...row.lineItemsJson, periodStart: "2023-04-01", periodEnd: "2024-03-31" },
  }));
}
