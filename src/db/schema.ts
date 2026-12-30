import { user } from "./auth-schema";
export * from "./auth-schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type WeeklyCashRow = {
  week: number;
  weekStart: string;
  inflows: string;
  operatingOutflows: string;
  debtService: string;
};

export const extractionStatus = pgEnum("extraction_status", [
  "pending", "needs_review", "verified", "failed",
]);
export const statementType = pgEnum("statement_type", [
  "balance_sheet", "income_statement", "cash_flow",
]);
export const projectStatus = pgEnum("project_status", [
  "ongoing", "completed", "discontinued",
]);
export const projectDecision = pgEnum("project_decision", [
  "continue", "review", "exit",
]);
export const covenantMetric = pgEnum("covenant_metric", [
  "DSCR", "DEBT_TO_EQUITY", "CURRENT_RATIO", "INTEREST_COVERAGE",
]);
export const covenantOperator = pgEnum("covenant_operator", ["GTE", "LTE"]);
export const auditActor = pgEnum("audit_actor", ["ai_extraction", "user_edit"]);

// Keep decimals and timestamps as strings across PostgreSQL and JSON boundaries.
const id = () => uuid("id").defaultRandom().primaryKey();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull();
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const rate = (name: string) => numeric(name, { precision: 10, scale: 4 });

export const companies = pgTable("companies", {
  id: id(),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  revision: integer("revision").default(0).notNull(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  industry: text("industry").notNull(),
  currency: text("currency").default("INR").notNull(),
  fiscalYearEnd: text("fiscal_year_end").notNull(),
  painPoints: jsonb("pain_points").$type<string[]>().default([]).notNull(),
  isDemo: boolean("is_demo").default(false).notNull(),
  createdAt: createdAt(),
}, t => [index("companies_user_idx").on(t.userId)]);

const companyId = () =>
  uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" });

export const uploadedDocuments = pgTable(
  "uploaded_documents",
  {
    id: id(),
    companyId: companyId(),
    docType: text("doc_type").notNull(),
    fileName: text("file_name").notNull(),
    fileUrl: text("file_url").notNull(),
    extractionStatus: extractionStatus("extraction_status").default("pending").notNull(),
    rawExtractedJson: jsonb("raw_extracted_json").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("uploaded_documents_company_idx").on(t.companyId)],
);

// Store private originals separately from the evidence used to review a draft.
export const documentOriginals = pgTable("document_originals", {
  documentId: uuid("document_id").primaryKey().references(() => uploadedDocuments.id, { onDelete: "cascade" }),
  content: text("content_base64").notNull(),
});

export const financialStatements = pgTable(
  "financial_statements",
  {
    id: id(),
    companyId: companyId(),
    periodLabel: text("period_label").notNull(),
    statementType: statementType("statement_type").notNull(),
    // A missing or inapplicable line item stays null, distinct from a reported zero.
    revenue: money("revenue"),
    ebitda: money("ebitda"),
    netIncome: money("net_income"),
    interestExpense: money("interest_expense"),
    cashAndEquivalents: money("cash_and_equivalents"),
    currentAssets: money("current_assets"),
    currentLiabilities: money("current_liabilities"),
    inventory: money("inventory"),
    accountsReceivable: money("accounts_receivable"),
    accountsPayable: money("accounts_payable"),
    totalAssets: money("total_assets"),
    totalDebt: money("total_debt"),
    totalEquity: money("total_equity"),
    operatingCashFlow: money("operating_cash_flow"),
    capex: money("capex"),
    lineItemsJson: jsonb("line_items_json").$type<Record<string, unknown>>(),
    isVerified: boolean("is_verified").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("financial_statements_company_period_idx").on(t.companyId, t.periodLabel),
    uniqueIndex("financial_statements_verified_scope_idx")
      .on(
        // Keep PostgreSQL's catalog spelling for this expression index. Drizzle
        // introspects all four keys as expressions when one key uses JSONB.
        sql`company_id`, sql`period_label`, sql`statement_type`,
        sql`COALESCE((line_items_json ->> 'scope'::text), ''::text)`,
      )
      .where(sql`is_verified`),
  ],
);

export const survivalProfiles = pgTable(
  "survival_profiles",
  {
    id: id(),
    companyId: companyId().unique(),
    startingCash: money("starting_cash").notNull(),
    receivablesDays: integer("receivables_days").notNull(),
    payablesDays: integer("payables_days").notNull(),
    inventoryDays: integer("inventory_days").notNull(),
    weeklyScheduleJson: jsonb("weekly_schedule_json").$type<WeeklyCashRow[]>().notNull(),
  },
  (t) => [
    check("survival_days_nonnegative", sql`
      ${t.receivablesDays} >= 0 and ${t.payablesDays} >= 0 and ${t.inventoryDays} >= 0
    `),
    check("survival_thirteen_weeks", sql`jsonb_array_length(${t.weeklyScheduleJson}) = 13`),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    initialInvestment: money("initial_investment").notNull(),
    additionalCapital: money("additional_capital").notNull(),
    annualRevenue: money("annual_revenue").notNull(),
    operatingCosts: money("operating_costs").notNull(),
    remainingCapex: money("remaining_capex").notNull(),
    expectedReturnPct: rate("expected_return_pct").notNull(),
    actualReturnPct: rate("actual_return_pct").notNull(),
    liquidationValue: money("liquidation_value").notNull(),
    riskScore: integer("risk_score").notNull(),
    strategicImportance: integer("strategic_importance").notNull(),
    status: projectStatus("status").notNull(),
    decision: projectDecision("decision").default("review").notNull(),
    isVerified: boolean("is_verified").default(false).notNull(),
  },
  (t) => [
    index("projects_company_idx").on(t.companyId),
    check("projects_risk_score_range", sql`${t.riskScore} between 1 and 10`),
    check("projects_strategic_importance_range", sql`${t.strategicImportance} between 1 and 10`),
  ],
);

export const loans = pgTable(
  "loans",
  {
    id: id(),
    companyId: companyId(),
    lenderName: text("lender_name").notNull(),
    principalOutstanding: money("principal_outstanding").notNull(),
    interestRatePct: rate("interest_rate_pct").notNull(),
    isSecured: boolean("is_secured").notNull(),
    monthlyRepayment: money("monthly_repayment").notNull(),
    maturityDate: date("maturity_date", { mode: "string" }).notNull(),
    collateralDesc: text("collateral_desc"),
    isVerified: boolean("is_verified").default(false).notNull(),
  },
  (t) => [index("loans_company_maturity_idx").on(t.companyId, t.maturityDate)],
);

export const covenants = pgTable(
  "covenants",
  {
    id: id(),
    loanId: uuid("loan_id").notNull().references(() => loans.id, { onDelete: "cascade" }),
    metric: covenantMetric("metric").notNull(),
    operator: covenantOperator("operator").notNull(),
    thresholdValue: rate("threshold_value").notNull(),
  },
  (t) => [index("covenants_loan_idx").on(t.loanId)],
);

export const scenarios = pgTable(
  "scenarios",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    assumptionsJson: jsonb("assumptions_json").$type<Record<string, unknown>>().notNull(),
    computedImpactJson: jsonb("computed_impact_json").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("scenarios_company_idx").on(t.companyId)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    companyId: companyId(),
    tableName: text("table_name").notNull(),
    recordId: uuid("record_id").notNull(),
    fieldName: text("field_name").notNull(),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
    actor: auditActor("actor").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_record_history_idx").on(t.companyId, t.tableName, t.recordId, t.createdAt),
  ],
);

// Legacy offline fixtures predate account ownership. Missing owners are never private identities.
export type Company = Omit<typeof companies.$inferSelect, "userId" | "revision"> & { userId?: string | null };
export type NewCompany = typeof companies.$inferInsert;
export type UploadedDocument = typeof uploadedDocuments.$inferSelect;
export type NewUploadedDocument = typeof uploadedDocuments.$inferInsert;
export type FinancialStatement = typeof financialStatements.$inferSelect;
export type NewFinancialStatement = typeof financialStatements.$inferInsert;
export type SurvivalProfile = typeof survivalProfiles.$inferSelect;
export type NewSurvivalProfile = typeof survivalProfiles.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Loan = typeof loans.$inferSelect;
export type NewLoan = typeof loans.$inferInsert;
export type Covenant = typeof covenants.$inferSelect;
export type NewCovenant = typeof covenants.$inferInsert;
export type Scenario = typeof scenarios.$inferSelect;
export type NewScenario = typeof scenarios.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;

export type DatabaseRows = {
  companies: Company[];
  uploadedDocuments: UploadedDocument[];
  financialStatements: FinancialStatement[];
  survivalProfiles: SurvivalProfile[];
  projects: Project[];
  loans: Loan[];
  covenants: Covenant[];
  scenarios: Scenario[];
  auditLogs: AuditLog[];
};
