export type DraftCell = {
  value: string | null;
  confidence: "high" | "medium" | "low";
  sourceExcerpt: string;
  location: string;
  corrected?: boolean;
};
export type DraftRecord = {
  kind: "loan" | "project" | "balance_sheet" | "income_statement" | "cash_flow";
  fields: Record<string, DraftCell>;
};
export type Extraction = { records: DraftRecord[]; evidence: unknown; raw: unknown };

export type ReviewRow = DraftRecord & { id: string; isVerified: boolean };
export type ReviewDocument = {
  id: string;
  fileName: string;
  revision: number;
  rows: ReviewRow[];
  error: string | null;
  canRetry: boolean;
  unreadablePages: number[];
};

export const distress = {
  high_debt: "High debt",
  loan_repayment_stress: "Loan repayment stress",
  cash_crunch: "Cash crunch",
  heavy_capex: "Heavy capex",
  asset_sales: "Asset sales",
};
export const kinds = {
  loan: "Loan", project: "Project", balance_sheet: "Balance sheet",
  income_statement: "Income statement", cash_flow: "Cash flow",
};
export function fieldLabel(field: string) {
  return field.replace(/Pct$/, " (%)").replace(/([A-Z])/g, " $1")
    .replace(/^./, c => c.toUpperCase()).replace("Ebitda", "EBITDA")
    .replace("Is Secured", "Secured").replace("Collateral Desc", "Collateral");
}
export const fields = {
  loan: ["lenderName", "principalOutstanding", "interestRatePct", "monthlyRepayment", "maturityDate", "isSecured", "collateralDesc"],
  project: ["name", "initialInvestment", "additionalCapital", "annualRevenue", "operatingCosts", "remainingCapex",
    "expectedReturnPct", "actualReturnPct", "liquidationValue", "riskScore", "strategicImportance", "status"],
  balance_sheet: ["cashAndEquivalents", "currentAssets", "currentLiabilities", "inventory", "accountsReceivable",
    "accountsPayable", "totalAssets", "totalDebt", "totalEquity"],
  income_statement: ["revenue", "costOfGoodsSold", "ebitda", "netIncome", "interestExpense"],
  cash_flow: ["operatingCashFlow", "capex"],
};
export const periodFields = ["periodLabel", "periodStart", "periodEnd", "scope", "unit"];
export const optionalFields = ["accountsReceivable", "accountsPayable", "operatingCashFlow", "collateralDesc"];
export function rowKeys(kind: DraftRecord["kind"]) {
  return kind === "loan" || kind === "project" ? fields[kind] : [...periodFields, ...fields[kind]];
}
export function rowName(row: DraftRecord) {
  return row.fields.lenderName?.value || row.fields.name?.value || row.fields.periodLabel?.value || kinds[row.kind];
}
export class ReviewError extends Error {}
