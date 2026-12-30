import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ledgerPrincipal } from "../engine/debt";
import { distress, fieldLabel, kinds, ReviewError, rowKeys, type Extraction, type ReviewDocument, type ReviewRow } from "../lib/drafts";
import type { Company, DatabaseRows, FinancialStatement, Loan, Project, UploadedDocument } from "./schema";

const name = z.string().trim().min(1).max(120);
const date = z.iso.date();
export const profileInput = z.strictObject({
  name, industry: name,
  fiscalYearEnd: z.string().regex(/^\d\d-\d\d$/).refine(v => date.safeParse("2000-" + v).success),
  painPoints: z.array(z.enum(Object.keys(distress) as (keyof typeof distress)[])).max(5)
    .refine(points => new Set(points).size === points.length),
});
export type ProfileInput = z.infer<typeof profileInput>;

const days = z.int().min(0).max(3650);
const flow = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/);
export const forecastInput = z.strictObject({
  baseline: z.string().length(64),
  receivablesDays: days, inventoryDays: days, payablesDays: days,
  weeks: z.array(z.strictObject({ inflows: flow, operatingOutflows: flow, debtService: flow })).length(13),
});
export type ForecastInput = z.infer<typeof forecastInput>;

const money = z.string().regex(/^-?\d{1,16}(\.\d{1,2})?$/);
const positive = money.refine(n => !n.startsWith("-"));
const rate = z.string().regex(/^-?\d{1,6}(\.\d{1,4})?$/);
const score = z.string().regex(/^(10|[1-9])$/).transform(Number);
const period = {
  periodLabel: z.string().trim().min(1).max(40), periodStart: date, periodEnd: date,
  unit: z.literal("INR crore"), scope: z.literal("consolidated"),
};
const recordTypes = {
  loan: z.strictObject({
    lenderName: name, principalOutstanding: positive, interestRatePct: rate.refine(n => !n.startsWith("-")),
    monthlyRepayment: positive, maturityDate: date, isSecured: z.enum(["true", "false"]).transform(v => v === "true"),
    collateralDesc: z.string().max(500).nullable(),
  }),
  project: z.strictObject({
    name, initialInvestment: positive, additionalCapital: positive, annualRevenue: money, operatingCosts: money,
    remainingCapex: positive, expectedReturnPct: rate, actualReturnPct: rate, liquidationValue: positive,
    riskScore: score, strategicImportance: score, status: z.enum(["ongoing", "completed", "discontinued"]),
  }),
  balance_sheet: z.strictObject({
    ...period, cashAndEquivalents: money, currentAssets: positive, currentLiabilities: positive,
    inventory: positive, accountsReceivable: money.nullable(), accountsPayable: money.nullable(),
    totalAssets: positive, totalDebt: positive, totalEquity: money,
  }),
  income_statement: z.strictObject({
    ...period, revenue: positive, costOfGoodsSold: positive, ebitda: money, netIncome: money, interestExpense: positive,
  }),
  cash_flow: z.strictObject({ ...period, operatingCashFlow: money.nullable(), capex: positive }),
};

const cell = z.strictObject({
  value: z.string().max(500).nullable(), confidence: z.enum(["high", "medium", "low"]),
  sourceExcerpt: z.string().max(4096), location: z.string().max(500),
});
const rowSchema = z.strictObject({
  kind: z.enum(["loan", "project", "balance_sheet", "income_statement", "cash_flow"]),
  fields: z.record(z.string(), cell),
}).superRefine((row, ctx) => {
  if (Object.keys(row.fields).some(key => !rowKeys(row.kind).includes(key))) {
    ctx.addIssue({ code: "custom", message: "Unknown column" });
  }
});
export const reviewInput = z.strictObject({
  documentId: z.uuid(), revision: z.int().nonnegative(), baseline: z.string().length(64),
  edits: z.array(z.strictObject({ rowId: z.uuid(), field: z.string().min(1).max(48), value: z.string().max(500) })).max(6000),
  confirm: z.boolean(),
});
export type ReviewInput = z.infer<typeof reviewInput>;
export type Sources = Record<string, Record<string, { fileName: string; location: string; corrected: boolean }>>;
export type ImportResult =
  | { extraction: Extraction }
  | { error: string; evidence: unknown };
export interface ImportFile {
  fileName: string;
  format: "csv" | "xlsx" | "pdf";
  bytes: Uint8Array;
}

export function audit(db: DatabaseRows, companyId: string, tableName: string, recordId: string,
  fieldName: string, oldValue: unknown, newValue: unknown) {
  if (JSON.stringify(oldValue) === JSON.stringify(newValue)) return;
  db.auditLogs.push({
    id: randomUUID(), companyId, tableName, recordId, fieldName, oldValue, newValue,
    actor: "user_edit", createdAt: new Date().toISOString(),
  });
}

export function editCompany(db: DatabaseRows, company: Company, data: ProfileInput) {
  const next = profileInput.parse(data);
  for (const key of Object.keys(next) as (keyof ProfileInput)[]) {
    audit(db, company.id, "companies", company.id, key, company[key], next[key]);
  }
  Object.assign(company, next);
}

export function queueItem(doc: UploadedDocument): ReviewDocument {
  const raw = doc.rawExtractedJson!;
  const pdf = raw.evidence as { unreadablePages?: number[] } | null;
  return {
    id: doc.id, fileName: doc.fileName, revision: Number(raw.revision),
    rows: raw.rows as ReviewRow[], error: typeof raw.error === "string" ? raw.error : null,
    canRetry: doc.extractionStatus === "failed" && raw.evidence != null,
    unreadablePages: pdf?.unreadablePages ?? [],
  };
}

export function verifiedSources(docs: UploadedDocument[]): Sources {
  const result: Sources = {};
  for (const doc of docs.filter(d => d.extractionStatus === "verified")
    .sort((a, b) => Number(a.rawExtractedJson?.sequence) - Number(b.rawExtractedJson?.sequence))) {
    const refs = (doc.rawExtractedJson?.sources ?? {}) as Sources;
    for (const [id, fields] of Object.entries(refs)) result[id] = { ...result[id], ...fields };
  }
  return result;
}

function readValues(row: ReviewRow) {
  const values = Object.fromEntries(Object.entries(row.fields).map(([key, field]) => [key, field.value]));
  const parsed = recordTypes[row.kind].safeParse(values);
  if (!parsed.success) {
    const key = String(parsed.error.issues[0]?.path[0] ?? "value");
    throw new ReviewError(kinds[row.kind] + " · Check " + fieldLabel(key) + " before locking this document.");
  }
  return parsed.data;
}

type Target = { table: "loans"; row: Loan } | { table: "projects"; row: Project }
  | { table: "financialStatements"; row: FinancialStatement };

function materialize(doc: UploadedDocument, entry: ReviewRow): Target {
  const data = readValues(entry);
  const base = { id: entry.id, companyId: doc.companyId, isVerified: entry.isVerified };
  if ("lenderName" in data) return { table: "loans", row: { ...base, ...data } };
  if ("name" in data) return { table: "projects", row: { ...base, ...data, decision: "review" } };
  const { periodLabel, periodStart, periodEnd, scope, unit, ...items } = data;
  if (periodStart >= periodEnd) throw new ReviewError("Check the statement start and end dates.");
  const lineItemsJson = { periodStart, periodEnd, scope, unit, source: doc.fileName, documentId: doc.id,
    ...("costOfGoodsSold" in items ? { costOfGoodsSold: items.costOfGoodsSold } : {}) };
  const amounts = Object.fromEntries(Object.entries(items).filter(([key]) => key !== "costOfGoodsSold"));
  return { table: "financialStatements", row: {
    ...base, createdAt: doc.createdAt, periodLabel, lineItemsJson,
    statementType: entry.kind as FinancialStatement["statementType"],
    revenue: null, ebitda: null, netIncome: null, interestExpense: null, cashAndEquivalents: null,
    currentAssets: null, currentLiabilities: null, inventory: null, accountsReceivable: null,
    accountsPayable: null, totalAssets: null, totalDebt: null, totalEquity: null, operatingCashFlow: null, capex: null,
    ...amounts,
  } };
}

function insert(db: DatabaseRows, target: Target) {
  if (target.table === "loans") db.loans.push(target.row);
  else if (target.table === "projects") db.projects.push(target.row);
  else db.financialStatements.push(target.row);
}

function mirrorDrafts(db: DatabaseRows, doc: UploadedDocument) {
  for (const entry of queueItem(doc).rows) {
    try {
      insert(db, materialize(doc, entry));
    } catch (error) {
      // Incomplete rows stay in the document queue until required fields are supplied.
      if (!(error instanceof ReviewError)) throw error;
    }
  }
}

export function stage(db: DatabaseRows, doc: UploadedDocument, result: ImportResult, digest: string) {
  const version = Number(doc.rawExtractedJson?.revision ?? 0) + 1;
  if ("error" in result) {
    doc.extractionStatus = "failed";
    doc.rawExtractedJson = { digest, revision: version, rows: [], ...result };
    return;
  }
  const { records, raw, evidence } = result.extraction;
  const parsed = z.array(rowSchema).min(1).max(500).safeParse(records);
  if (!parsed.success) throw new ReviewError("Check the columns and upload up to 500 records at a time.");
  const rows: ReviewRow[] = parsed.data.map(({ kind, fields }) => ({
    kind, id: randomUUID(), isVerified: false,
    fields: Object.fromEntries(rowKeys(kind).map(key => [key, fields[key] ?? {
      value: null, location: "Not present", sourceExcerpt: "", confidence: "low",
    }])),
  }));
  // ExcelJS exposes Date objects and undefined optional cell attributes.
  doc.rawExtractedJson = JSON.parse(JSON.stringify({ digest, revision: version, isVerified: false, raw, evidence, rows }));
  doc.extractionStatus = "needs_review";
  mirrorDrafts(db, doc);
}

function findExisting(db: DatabaseRows, target: Target) {
  const current = (row: Loan | Project | FinancialStatement) => row.companyId === target.row.companyId && row.isVerified;
  if (target.table === "loans") {
    const loan = target.row;
    return db.loans.find(row => current(row) && row.lenderName.toLowerCase() === loan.lenderName.toLowerCase()
      && row.maturityDate === loan.maturityDate);
  }
  if (target.table === "projects") {
    const project = target.row;
    return db.projects.find(row => current(row) && row.name.toLowerCase() === project.name.toLowerCase());
  }
  const statement = target.row;
  const basis = statement.lineItemsJson!;
  const label = (value: string) => value.toUpperCase().replace(/\s+/g, "");
  const period = db.financialStatements.filter(row => {
    if (!current(row) || row.lineItemsJson?.scope !== basis.scope) return false;
    const sameDates = row.lineItemsJson?.periodStart === basis.periodStart
      && row.lineItemsJson?.periodEnd === basis.periodEnd;
    if (sameDates !== (label(row.periodLabel) === label(statement.periodLabel))) {
      throw new ReviewError("The reporting period label conflicts with the verified dates. Check the label and dates before locking.");
    }
    return sameDates;
  });
  // Keep the profile's display label and the source's original spelling in the review history.
  if (period[0]) statement.periodLabel = period[0].periodLabel;
  return period.find(row => row.statementType === statement.statementType);
}

function promote(db: DatabaseRows, doc: UploadedDocument, rows: ReviewRow[]) {
  const { companyId } = doc;
  const sources: Sources = {};
  const processed = new Set<string>();
  for (const entry of rows) {
    entry.isVerified = true;
    const target = materialize(doc, entry);
    const existing = findExisting(db, target);
    const id = existing?.id ?? entry.id;
    if (processed.has(id)) throw new ReviewError("Duplicate record. Check project names, loan maturities and statement periods.");
    processed.add(id);
    const source: Sources[string] = {};
    for (const [field, cell] of Object.entries(entry.fields)) {
      source[field] = { fileName: doc.fileName, location: cell.location, corrected: cell.corrected === true };
    }
    sources[id] = source;
    if (existing) {
      if (target.table === "projects" && "decision" in existing) target.row.decision = existing.decision;
      target.row.id = id;
      for (const [field, value] of Object.entries(target.row)) {
        audit(db, companyId, target.table, id, field, Reflect.get(existing, field), value);
      }
      Object.assign(existing, target.row);
    } else insert(db, target);
    audit(db, companyId, target.table, id, "isVerified", false, true);
    audit(db, companyId, target.table, id, "source", null, { documentId: doc.id, rowId: entry.id });
  }
  const balance = db.financialStatements.filter(row => row.isVerified && row.companyId === companyId
    && row.lineItemsJson?.scope === "consolidated" && row.statementType === "balance_sheet")
    .sort((a, b) => String(b.lineItemsJson?.periodEnd).localeCompare(String(a.lineItemsJson?.periodEnd)))[0];
  if (balance && rows.some(row => row.kind === "loan")) {
    const principal = ledgerPrincipal(db.loans.filter(loan => loan.companyId === companyId && loan.isVerified));
    if (principal !== balance.totalDebt && !processed.has(balance.id)) {
      audit(db, companyId, "financialStatements", balance.id, "totalDebt", balance.totalDebt, principal);
      balance.totalDebt = principal;
      (sources[balance.id] ??= {}).totalDebt = {
        fileName: "Verified loan ledger", location: "Sum of all verified principal balances", corrected: true,
      };
    }
  }
  if (balance && processed.has(balance.id) && balance.cashAndEquivalents !== null) {
    const survival = db.survivalProfiles.find(row => row.companyId === companyId);
    if (survival) {
      if (survival.weeklyScheduleJson[0]!.weekStart <= String(balance.lineItemsJson?.periodEnd)) {
        throw new ReviewError("The 13-week cash schedule predates this reporting period's close. A reviewed forecast starting after the close is required. The previous profile is unchanged.");
      }
      audit(db, companyId, "survivalProfiles", survival.id, "startingCash", survival.startingCash, balance.cashAndEquivalents);
      survival.startingCash = balance.cashAndEquivalents;
      sources[survival.id] = { startingCash: sources[balance.id]!.cashAndEquivalents! };
    }
  }
  doc.extractionStatus = "verified";
  Object.assign(doc.rawExtractedJson!, {
    isVerified: true, sources, sequence: db.auditLogs.length, verifiedAt: new Date().toISOString(),
  });
}

export function applyReview(db: DatabaseRows, companyId: string, input: ReviewInput) {
  const doc = db.uploadedDocuments.find(item => item.id === input.documentId && item.companyId === companyId);
  if (!doc || doc.extractionStatus !== "needs_review" || doc.rawExtractedJson?.revision !== input.revision) {
    throw new ReviewError("Review changed or already locked. Reload Data Hub.");
  }
  const { rows } = queueItem(doc);
  const ids = new Set(rows.map(row => row.id));
  const retain = (row: Loan | Project | FinancialStatement) =>
    row.companyId !== companyId || row.isVerified || !ids.has(row.id);
  db.loans = db.loans.filter(retain);
  db.projects = db.projects.filter(retain);
  db.financialStatements = db.financialStatements.filter(retain);
  for (const edit of input.edits) {
    const row = rows.find(item => item.id === edit.rowId);
    if (!row || !rowKeys(row.kind).includes(edit.field)) throw new ReviewError("Unknown field or row.");
    const cell = row.fields[edit.field]!;
    const next = edit.value.trim() || null;
    const table = row.kind === "loan" ? "loans" : row.kind === "project" ? "projects" : "financialStatements";
    audit(db, companyId, table, row.id, edit.field, cell.value, next);
    if (cell.value !== next) cell.corrected = true;
    cell.value = next;
  }
  doc.rawExtractedJson.revision = input.revision + 1;
  if (input.confirm) promote(db, doc, rows);
  else mirrorDrafts(db, doc);
}
