import { z } from "zod";
import * as schema from "./schema";

const id = z.uuid();
const text = z.string().min(1);
const createdAt = z.iso.datetime({ offset: true });
const money = z.string().regex(/^-?\d{1,16}(\.\d{1,2})?$/);
const rate = z.string().regex(/^-?\d{1,6}(\.\d{1,4})?$/);
const score = z.int().min(1).max(10);
const days = z.int().nonnegative();
const jsonObject = z.record(z.string(), z.json());
const child = { id, companyId: id };

const week = z.strictObject({
  week: z.int().min(1).max(13),
  weekStart: z.iso.date(),
  inflows: money,
  operatingOutflows: money,
  debtService: money,
});

// Reject unexpected keys so an older app cannot silently discard newer data.
const database: z.ZodType<schema.DatabaseRows> = z.strictObject({
  companies: z.array(z.strictObject({
    id, slug: text, name: text, industry: text, currency: z.string().length(3),
    userId: text.nullish(), fiscalYearEnd: text, painPoints: z.array(text), isDemo: z.boolean(), createdAt,
  })),
  uploadedDocuments: z.array(z.strictObject({
    ...child, docType: text, fileName: text, fileUrl: text, createdAt,
    extractionStatus: z.enum(schema.extractionStatus.enumValues),
    rawExtractedJson: jsonObject.nullable(),
  })),
  financialStatements: z.array(z.strictObject({
    ...child, periodLabel: text, statementType: z.enum(schema.statementType.enumValues),
    revenue: money.nullable(), ebitda: money.nullable(), netIncome: money.nullable(),
    interestExpense: money.nullable(), cashAndEquivalents: money.nullable(),
    currentAssets: money.nullable(), currentLiabilities: money.nullable(),
    inventory: money.nullable(), accountsReceivable: money.nullable(),
    accountsPayable: money.nullable(), totalAssets: money.nullable(),
    totalDebt: money.nullable(), totalEquity: money.nullable(),
    operatingCashFlow: money.nullable(), capex: money.nullable(),
    lineItemsJson: jsonObject.nullable(), isVerified: z.boolean(), createdAt,
  })),
  survivalProfiles: z.array(z.strictObject({
    ...child, startingCash: money, receivablesDays: days, payablesDays: days,
    inventoryDays: days, weeklyScheduleJson: z.array(week).length(13).refine(
      (rows) => rows.every((row, i) => row.week === i + 1 &&
        (i === 0 || Date.parse(row.weekStart) - Date.parse(rows[i - 1]!.weekStart) === 604800000)),
      "Expected 13 consecutive weekly rows in order",
    ),
  })),
  projects: z.array(z.strictObject({
    ...child, name: text, initialInvestment: money, additionalCapital: money,
    annualRevenue: money, operatingCosts: money, remainingCapex: money,
    expectedReturnPct: rate, actualReturnPct: rate, liquidationValue: money,
    riskScore: score, strategicImportance: score,
    status: z.enum(schema.projectStatus.enumValues),
    decision: z.enum(schema.projectDecision.enumValues),
    // Before the review queue existed this table held confirmed projects only.
    isVerified: z.boolean().default(true),
  })),
  loans: z.array(z.strictObject({
    ...child, lenderName: text, principalOutstanding: money, interestRatePct: rate,
    isSecured: z.boolean(), monthlyRepayment: money, maturityDate: z.iso.date(),
    collateralDesc: z.string().nullable(), isVerified: z.boolean(),
  })),
  covenants: z.array(z.strictObject({
    id, loanId: id, metric: z.enum(schema.covenantMetric.enumValues),
    operator: z.enum(schema.covenantOperator.enumValues), thresholdValue: rate,
  })),
  scenarios: z.array(z.strictObject({
    ...child, name: text, assumptionsJson: jsonObject, computedImpactJson: jsonObject, createdAt,
  })),
  auditLogs: z.array(z.strictObject({
    ...child, tableName: text, recordId: id, fieldName: text, oldValue: z.json(),
    newValue: z.json(), actor: z.enum(schema.auditActor.enumValues), createdAt,
  })),
});

function unique(keys: string[], name: string) {
  if (new Set(keys).size !== keys.length) throw new Error(`Duplicate ${name} in local data`);
}

export function validateDatabase(value: unknown): schema.DatabaseRows {
  const db = database.parse(value);
  const companies = new Set(db.companies.map((row) => row.id));
  const loans = new Set(db.loans.map((row) => row.id));
  unique(db.companies.map((row) => row.slug), "company slug");
  unique(db.survivalProfiles.map((row) => row.companyId), "survival profile");
  unique(db.financialStatements.filter((row) => row.isVerified).map((row) =>
    JSON.stringify([row.companyId, row.periodLabel, row.statementType, row.lineItemsJson?.scope ?? ""])
  ), "verified statement");

  for (const table of Object.keys(db) as (keyof schema.DatabaseRows)[]) {
    unique(db[table].map((row) => row.id), `${table} ID`);
    for (const row of db[table]) {
      if ("companyId" in row && !companies.has(row.companyId)) {
        throw new Error(`Unknown company in ${table}`);
      }
      if ("loanId" in row && !loans.has(row.loanId)) {
        throw new Error("Unknown loan in covenants");
      }
    }
  }
  return db;
}
