import { randomUUID } from "node:crypto";
import { z } from "zod";
import { remainingMonths } from "../engine/debt";
import { isMatured } from "../engine/partial";
import { reconcileDebt, type DebtResolution } from "../engine/reconciliation";
import { dec } from "../engine/utils";
import { covenantFields, covenantLimit, covenantRules, readLimits, unreadLimit, type CovenantLimits } from "../lib/covenants";
import { applyUnit, asideReason, rawUnits, unitOf } from "../lib/document-normalization";
import type { PageMethod } from "../lib/document-reading";
import { distress, fieldLabel, kinds, lineItemFields, ReviewError, rowKeys, type Extraction, type ReviewDocument, type ReviewRow } from "../lib/drafts";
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

/** Record an explanation, an explicit choice of governing figure, or both. */
export const reconciliationInput = z.strictObject({
  baseline: z.string().length(64),
  governs: z.enum(["balance_sheet", "loan_ledger"]).nullable(),
  note: z.string().trim().max(500),
}).refine(input => input.governs !== null || input.note.length > 0);
export type ReconciliationInput = z.infer<typeof reconciliationInput>;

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
    // Drafts staged before covenant columns existed have no such keys.
    ...Object.fromEntries(covenantFields.map(field => [field, covenantLimit.nullish()])),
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
  cash_flow: z.strictObject({
    ...period, operatingCashFlow: money.nullable(), capex: positive, openingCash: money.nullable(), closingCash: money.nullable(),
  }),
};

const confidence = z.enum(["high", "medium", "low"]);
const cell = z.strictObject({
  value: z.string().max(500).nullable(), confidence,
  sourceExcerpt: z.string().max(4096), location: z.string().max(500),
  source: z.strictObject({
    pageNumber: z.int().positive(), snippet: z.string().transform(text => text.slice(0, 4096)),
    rawValue: z.string().max(500), rawUnit: z.enum(rawUnits).nullable(), confidence,
  }).optional(),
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
  // Printed units a reviewer corrected. The server repeats each conversion from the printed amount.
  units: z.array(z.strictObject({ rowId: z.uuid(), unit: z.enum(rawUnits) })).max(500).optional(),
  excluded: z.array(z.uuid()).max(500).optional(),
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
  const pdf = raw.evidence as { unreadablePages?: number[]; methods?: PageMethod[] } | null;
  return {
    id: doc.id, fileName: doc.fileName, revision: Number(raw.revision),
    rows: raw.rows as ReviewRow[], error: typeof raw.error === "string" ? raw.error : null,
    canRetry: doc.extractionStatus === "failed" && raw.evidence != null,
    unreadablePages: pdf?.unreadablePages ?? [],
    isPdf: doc.docType === "pdf", methods: pdf?.methods ?? [], notes: (raw.notes ?? []) as string[],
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

/** Add, change or remove one facility's covenants. Metrics left undefined keep their current limit. */
export function setCovenants(db: DatabaseRows, companyId: string, loanId: string, limits: Partial<CovenantLimits>) {
  const saved: string[] = [];
  for (const { metric, operator } of covenantRules) {
    const limit = limits[metric];
    if (limit === undefined) continue;
    const current = db.covenants.filter(row => row.loanId === loanId && row.metric === metric && row.operator === operator);
    // Four decimals match the database column, so a saved limit reads back unchanged.
    const thresholdValue = limit === null ? null : dec(limit).toFixed(4);
    if (thresholdValue === null) {
      for (const row of current) audit(db, companyId, "covenants", row.id, "covenant", { ...row }, null);
      db.covenants = db.covenants.filter(row => !current.includes(row));
    } else if (current.length) {
      for (const row of current) {
        if (dec(row.thresholdValue).eq(thresholdValue)) continue;
        audit(db, companyId, "covenants", row.id, "thresholdValue", row.thresholdValue, thresholdValue);
        row.thresholdValue = thresholdValue;
      }
      saved.push(...current.map(row => row.id));
    } else {
      const row = { id: randomUUID(), loanId, metric, operator, thresholdValue };
      db.covenants.push(row);
      audit(db, companyId, "covenants", row.id, "covenant", null, row);
      saved.push(row.id);
    }
  }
  return saved;
}

/** Save a reviewer's covenant terms for a verified facility, unless someone changed them first. */
export function editCovenants(db: DatabaseRows, companyId: string, loanId: string, expected: CovenantLimits, next: CovenantLimits) {
  if (!db.loans.some(loan => loan.id === loanId && loan.companyId === companyId && loan.isVerified)) {
    throw new ReviewError("This loan is not in the verified ledger. Reload before saving.");
  }
  const current = readLimits(db.covenants, loanId);
  if (covenantRules.some(({ metric }) => current[metric] !== expected[metric])) {
    throw new ReviewError("These covenants changed. Reload before saving.");
  }
  setCovenants(db, companyId, loanId, next);
}

function readValues(row: ReviewRow) {
  const unread = Object.entries(row.fields).find(([field, cell]) => unreadLimit(field, cell));
  if (unread) {
    throw new ReviewError(kinds[row.kind] + " · Check " + fieldLabel(unread[0]) + " before locking this document. Enter a multiple such as 1.25.");
  }
  const values = Object.fromEntries(Object.entries(row.fields).map(([key, field]) => [key, field.value]));
  const parsed = recordTypes[row.kind].safeParse(values);
  if (!parsed.success) {
    const key = String(parsed.error.issues[0]?.path[0] ?? "value");
    if (key === "scope" && values.scope === "standalone") {
      throw new ReviewError(kinds[row.kind] + " · Check Scope. Parity analyses consolidated figures. Leave this record out, or switch its scope if the company has no group accounts.");
    }
    throw new ReviewError(kinds[row.kind] + " · Check " + fieldLabel(key) + " before locking this document.");
  }
  return parsed.data;
}

type Target = { table: "loans"; row: Loan } | { table: "projects"; row: Project }
  | { table: "financialStatements"; row: FinancialStatement };

function materialize(doc: UploadedDocument, entry: ReviewRow): Target {
  const data = readValues(entry);
  const base = { id: entry.id, companyId: doc.companyId, isVerified: entry.isVerified };
  if ("lenderName" in data) {
    // Covenant limits belong to their own table, linked to the facility once it is verified.
    const loan = Object.fromEntries(Object.entries(data).filter(([key]) => !covenantFields.includes(key))) as Omit<Loan, keyof typeof base>;
    return { table: "loans", row: { ...base, ...loan } };
  }
  if ("name" in data) return { table: "projects", row: { ...base, ...data, decision: "review" } };
  const { periodLabel, periodStart, periodEnd, scope, unit, ...items } = data;
  if (periodStart >= periodEnd) throw new ReviewError("Check the statement start and end dates.");
  const entries = Object.entries(items);
  const lineItemsJson = { periodStart, periodEnd, scope, unit, source: doc.fileName, documentId: doc.id,
    ...Object.fromEntries(entries.filter(([key, value]) => lineItemFields.includes(key) && value !== null)) };
  const amounts = Object.fromEntries(entries.filter(([key]) => !lineItemFields.includes(key)));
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
    if (entry.excluded) continue;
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
  const { records, raw, evidence, notes } = result.extraction;
  const parsed = z.array(rowSchema).min(1).max(500).safeParse(records);
  if (!parsed.success) throw new ReviewError("Check the columns and upload up to 500 records at a time.");
  const rows: ReviewRow[] = parsed.data.map(({ kind, fields }) => ({
    kind, id: randomUUID(), isVerified: false,
    fields: Object.fromEntries(rowKeys(kind).map(key => [key, fields[key] ?? {
      value: null, location: "Not present", sourceExcerpt: "", confidence: "low",
    }])),
  }));
  for (const row of rows) if (asideReason(row, rows)) row.excluded = true;
  // ExcelJS exposes Date objects and undefined optional cell attributes.
  doc.rawExtractedJson = JSON.parse(JSON.stringify({ digest, revision: version, isVerified: false, raw, evidence, notes, rows }));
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

/** Newest first. Every reader of the current close must agree on this order. */
export function verifiedStatements(db: DatabaseRows, companyId: string, type?: FinancialStatement["statementType"]) {
  return db.financialStatements.filter(row => row.isVerified && row.companyId === companyId
    && row.lineItemsJson?.scope === "consolidated" && (!type || row.statementType === type))
    .sort((a, b) => String(b.lineItemsJson?.periodEnd).localeCompare(String(a.lineItemsJson?.periodEnd)));
}

function promote(db: DatabaseRows, doc: UploadedDocument, rows: ReviewRow[]) {
  const { companyId } = doc;
  const sources: Sources = {};
  const processed = new Set<string>();
  const close = () => verifiedStatements(db, companyId)[0]?.lineItemsJson?.periodEnd as string | undefined;
  const survival = db.survivalProfiles.find(row => row.companyId === companyId);
  const outdated = (end?: string) => !!end && !!survival && survival.weeklyScheduleJson[0]!.weekStart <= end;
  const wasOutdated = outdated(close());
  for (const entry of rows) {
    entry.isVerified = true;
    const target = materialize(doc, entry);
    const existing = findExisting(db, target);
    const id = existing?.id ?? entry.id;
    if (processed.has(id)) throw new ReviewError("Duplicate record. Check project names, loan maturities and statement periods.");
    processed.add(id);
    const source: Sources[string] = {};
    for (const [field, cell] of Object.entries(entry.fields)) {
      if (covenantFields.includes(field) && cell.value === null) continue;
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
    if (target.table === "loans") {
      // A blank cell leaves any existing covenant alone. Remove one in the covenant editor.
      for (const { metric, field } of covenantRules) {
        const limit = entry.fields[field]?.value;
        if (!limit) continue;
        const [covenant] = setCovenants(db, companyId, id, { [metric]: limit });
        sources[covenant!] = { thresholdValue: source[field]! };
      }
    }
    audit(db, companyId, target.table, id, "isVerified", false, true);
    audit(db, companyId, target.table, id, "source", null, { documentId: doc.id, rowId: entry.id });
  }
  // The balance sheet keeps its reported debt. Reconciliation compares it with the ledger.
  const end = close();
  if (end) {
    const matured = db.loans.find(loan => processed.has(loan.id)
      && isMatured({ ...loan, remainingMonths: remainingMonths(end, loan.maturityDate) }));
    if (matured) {
      throw new ReviewError("Loan · Check Maturity Date. " + matured.lenderName + " matures on or before the " + end + " close.");
    }
  }
  const balance = verifiedStatements(db, companyId, "balance_sheet")[0];
  if (survival && outdated(end)) {
    // A new close never waits for the old forecast. Its opening cash belongs to the earlier period.
    if (!wasOutdated) audit(db, companyId, "survivalProfiles", survival.id, "status", "current", "needs_renewal");
  } else if (survival && balance && processed.has(balance.id) && balance.cashAndEquivalents !== null) {
    audit(db, companyId, "survivalProfiles", survival.id, "startingCash", survival.startingCash, balance.cashAndEquivalents);
    survival.startingCash = balance.cashAndEquivalents;
    sources[survival.id] = { startingCash: sources[balance.id]!.cashAndEquivalents! };
  }
  doc.extractionStatus = "verified";
  Object.assign(doc.rawExtractedJson!, {
    isVerified: true, sources, sequence: db.auditLogs.length, verifiedAt: new Date().toISOString(),
  });
}

/** Preserve both debt figures. Attach the explanation to the balance sheet it was written for. */
export function explainDebt(db: DatabaseRows, companyId: string, input: ReconciliationInput) {
  const { governs, note } = reconciliationInput.parse(input);
  const balance = verifiedStatements(db, companyId, "balance_sheet")[0];
  const loans = db.loans.filter(loan => loan.companyId === companyId && loan.isVerified);
  if (!balance || balance.totalDebt === null || !loans.length) {
    throw new ReviewError("Confirm a balance sheet and a loan ledger before reconciling debt.");
  }
  const previous = (balance.lineItemsJson?.debtReconciliation ?? null) as DebtResolution | null;
  const position = reconcileDebt(balance.totalDebt, loans, previous);
  if (position.status === "balanced") throw new ReviewError("The balance sheet and loan ledger already agree.");
  const next = {
    balanceSheetDebt: position.balanceSheetDebt, loanLedgerDebt: position.loanLedgerDebt,
    difference: position.unreconciledDebtDifference, governs: governs ?? position.governs, note,
    resolvedAt: new Date().toISOString(),
  };
  audit(db, companyId, "financialStatements", balance.id, "debtReconciliation", previous, next);
  balance.lineItemsJson = { ...balance.lineItemsJson, debtReconciliation: next };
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
  for (const { rowId, unit } of input.units ?? []) {
    const row = rows.find(item => item.id === rowId);
    if (!row) throw new ReviewError("Unknown field or row.");
    audit(db, companyId, "uploadedDocuments", doc.id, "sourceUnit", { rowId, unit: unitOf(row) }, { rowId, unit });
    row.fields = applyUnit(row, unit).fields;
  }
  if (input.excluded) {
    if (input.excluded.some(id => !ids.has(id))) throw new ReviewError("Unknown field or row.");
    for (const row of rows) row.excluded = input.excluded.includes(row.id);
  }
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
  if (!input.confirm) return mirrorDrafts(db, doc);
  const included = rows.filter(row => !row.excluded);
  if (!included.length) throw new ReviewError("Check at least one record to save from this document.");
  promote(db, doc, included);
}
