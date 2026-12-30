import type { FinancialStatement, WeeklyCashRow } from "@/db/schema";
import { gensolDemo } from "@/fixtures/gensol";
import type { CompanyWorkspaceDTO, PresetId, SandboxOverlayState } from "./types";
export type { CompanyWorkspaceDTO, PresetId, SandboxOverlayState } from "./types";

// The public baselines and solved plans are shared across every visitor. Freeze the
// nested rows as well as the collections, without freezing the seed used by the DB.
export function immutable<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

const sample = structuredClone(gensolDemo);
const sampleEV: CompanyWorkspaceDTO = {
  company: sample.companies[0]!,
  financialStatements: sample.financialStatements,
  survivalProfile: sample.survivalProfiles[0]!,
  projects: sample.projects,
  loans: sample.loans,
  covenants: sample.covenants,
};

// All amounts are synthetic, in INR crores. Each company has its own stable UUID
// namespace. IDs stay constant across refreshes and must not depend on array order.
const kova = (row: number) => `b78d4ef1-1280-4741-91a2-${String(row).padStart(12, "0")}`;
const verve = (row: number) => `83a12ee7-e4fc-4e80-a106-${String(row).padStart(12, "0")}`;
const createdAt = "2025-04-01T00:00:00.000Z";
const basis = {
  unit: "INR crore", scope: "consolidated", source: "Synthetic FY25 demo",
  periodStart: "2024-04-01", periodEnd: "2025-03-31",
};
const statement = {
  createdAt, periodLabel: "FY25", isVerified: true,
  revenue: null, ebitda: null, netIncome: null, interestExpense: null,
  cashAndEquivalents: null, currentAssets: null, currentLiabilities: null,
  inventory: null, accountsReceivable: null, accountsPayable: null, totalAssets: null,
  totalDebt: null, totalEquity: null, operatingCashFlow: null, capex: null,
} satisfies Omit<FinancialStatement, "id" | "companyId" | "statementType" | "lineItemsJson">;

// Same calendar as Sample EV. The cash ledgers contain contractual payments on
// each facility's monthly due date, separately from operating outflows.
function schedule(rows: [inflows: string, operatingOutflows: string, debtService: string][]): WeeklyCashRow[] {
  return rows.map(([inflows, operatingOutflows, debtService], index) => {
    const { week, weekStart } = sampleEV.survivalProfile.weeklyScheduleJson[index]!;
    return { week, weekStart, inflows, operatingOutflows, debtService };
  });
}

const kovaConsumer: CompanyWorkspaceDTO = {
  company: {
    id: kova(1), slug: "kova-consumer", name: "Kova Consumer Goods (Demo)",
    industry: "Packaged foods & consumer goods", currency: "INR", fiscalYearEnd: "03-31",
    painPoints: ["cash_crunch", "loan_repayment_stress"], isDemo: true, createdAt,
  },
  financialStatements: [
    {
      ...statement, id: kova(2), companyId: kova(1), statementType: "balance_sheet",
      cashAndEquivalents: "8.00", currentAssets: "200.00", currentLiabilities: "165.00",
      inventory: "73.50", accountsReceivable: "112.00", accountsPayable: "26.25",
      totalAssets: "470.00", totalDebt: "220.00", totalEquity: "140.00",
      lineItemsJson: { ...basis, otherCurrentAssets: "6.50", nonCurrentAssets: "270.00", nonCurrentLiabilities: "165.00" },
    },
    {
      ...statement, id: kova(3), companyId: kova(1), statementType: "income_statement",
      revenue: "365.00", ebitda: "68.00", netIncome: "23.36", interestExpense: "24.00",
      lineItemsJson: {
        ...basis, costOfGoodsSold: "273.75", creditSales: "365.00", creditPurchases: "273.75",
        depreciationAndAmortization: "12.00", ebit: "56.00", incomeTax: "8.64",
      },
    },
    {
      ...statement, id: kova(4), companyId: kova(1), statementType: "cash_flow",
      operatingCashFlow: "45.00", capex: "65.00",
      lineItemsJson: { ...basis, scheduledPrincipal: "38.16", cashInterestDue: "24.00" },
    },
  ],
  survivalProfile: {
    id: kova(5), companyId: kova(1), startingCash: "8.00",
    receivablesDays: 112, inventoryDays: 98, payablesDays: 35,
    weeklyScheduleJson: schedule([
      ["6.10", "6.00", "2.80"], ["6.70", "6.30", "0.00"], ["6.60", "6.30", "0.00"],
      ["6.30", "6.10", "2.38"], ["5.90", "6.00", "0.00"], ["7.30", "6.70", "2.80"],
      ["7.00", "6.50", "0.00"], ["6.80", "6.40", "0.00"], ["6.50", "6.20", "2.38"],
      ["6.75", "6.50", "2.80"], ["7.10", "6.40", "0.00"], ["6.20", "6.00", "0.00"],
      ["6.40", "6.30", "2.38"],
    ]),
  },
  projects: [
    {
      id: kova(11), companyId: kova(1), name: "Essential Foods Portfolio", decision: "continue",
      initialInvestment: "94.00", additionalCapital: "16.00", remainingCapex: "12.00",
      annualRevenue: "205.00", operatingCosts: "155.00", liquidationValue: "44.00",
      expectedReturnPct: "19.0000", actualReturnPct: "21.0000", riskScore: 3,
      strategicImportance: 10, status: "ongoing", isVerified: true,
    },
    {
      id: kova(12), companyId: kova(1), name: "Retail Distribution", decision: "continue",
      initialInvestment: "42.00", additionalCapital: "8.00", remainingCapex: "6.00",
      annualRevenue: "136.00", operatingCosts: "116.00", liquidationValue: "26.00",
      expectedReturnPct: "16.0000", actualReturnPct: "18.5000", riskScore: 4,
      strategicImportance: 9, status: "ongoing", isVerified: true,
    },
    {
      id: kova(13), companyId: kova(1), name: "Direct Fulfilment Depots", decision: "review",
      initialInvestment: "70.00", additionalCapital: "16.00", remainingCapex: "22.00",
      annualRevenue: "24.00", operatingCosts: "26.00", liquidationValue: "45.00",
      expectedReturnPct: "14.0000", actualReturnPct: "-2.3000", riskScore: 8,
      strategicImportance: 4, status: "ongoing", isVerified: true,
    },
  ],
  loans: [
    {
      id: kova(21), companyId: kova(1), lenderName: "Orchard Trade Bank",
      principalOutstanding: "130.00", interestRatePct: "10.5000", monthlyRepayment: "2.80",
      maturityDate: "2030-03-07", isSecured: true, collateralDesc: "Assigned retail receivables", isVerified: true,
    },
    {
      id: kova(22), companyId: kova(1), lenderName: "Westport Commercial Finance",
      principalOutstanding: "90.00", interestRatePct: "12.0000", monthlyRepayment: "2.38",
      maturityDate: "2029-03-28", isSecured: true, collateralDesc: "Finished goods inventory", isVerified: true,
    },
  ],
  covenants: [
    { id: kova(31), loanId: kova(21), metric: "DSCR", operator: "GTE", thresholdValue: "1.2500" },
    { id: kova(32), loanId: kova(22), metric: "DEBT_TO_EQUITY", operator: "LTE", thresholdValue: "1.5000" },
    { id: kova(33), loanId: kova(21), metric: "CURRENT_RATIO", operator: "GTE", thresholdValue: "1.1000" },
  ],
};

const vervePrecision: CompanyWorkspaceDTO = {
  company: {
    id: verve(1), slug: "verve-precision", name: "Verve Precision Mfg (Demo)",
    industry: "Precision engineering & manufacturing", currency: "INR", fiscalYearEnd: "03-31",
    painPoints: ["heavy_capex", "asset_sales", "loan_repayment_stress"], isDemo: true, createdAt,
  },
  financialStatements: [
    {
      ...statement, id: verve(2), companyId: verve(1), statementType: "balance_sheet",
      cashAndEquivalents: "18.00", currentAssets: "310.00", currentLiabilities: "245.00",
      inventory: "126.00", accountsReceivable: "165.00", accountsPayable: "96.00",
      totalAssets: "1070.00", totalDebt: "600.00", totalEquity: "310.00",
      lineItemsJson: { ...basis, otherCurrentAssets: "1.00", nonCurrentAssets: "760.00", nonCurrentLiabilities: "515.00" },
    },
    {
      ...statement, id: verve(3), companyId: verve(1), statementType: "income_statement",
      revenue: "1095.00", ebitda: "220.00", netIncome: "82.50", interestExpense: "62.00",
      lineItemsJson: {
        ...basis, costOfGoodsSold: "730.00", creditSales: "1095.00", creditPurchases: "730.00",
        depreciationAndAmortization: "48.00", ebit: "172.00", incomeTax: "27.50",
      },
    },
    {
      ...statement, id: verve(4), companyId: verve(1), statementType: "cash_flow",
      operatingCashFlow: "115.00", capex: "220.00",
      lineItemsJson: { ...basis, scheduledPrincipal: "59.68", cashInterestDue: "62.00" },
    },
  ],
  survivalProfile: {
    id: verve(5), companyId: verve(1), startingCash: "18.00",
    receivablesDays: 55, inventoryDays: 63, payablesDays: 48,
    weeklyScheduleJson: schedule([
      ["18.30", "17.40", "4.44"], ["19.50", "18.80", "3.48"], ["16.50", "16.10", "0.00"],
      ["18.30", "17.50", "2.22"], ["19.40", "18.50", "0.00"], ["17.40", "16.90", "4.44"],
      ["19.50", "18.80", "3.48"], ["17.80", "17.00", "0.00"], ["20.30", "19.30", "2.22"],
      ["17.30", "16.70", "4.44"], ["18.20", "17.80", "3.48"], ["19.50", "18.70", "0.00"],
      ["16.90", "16.10", "2.22"],
    ]),
  },
  projects: [
    {
      id: verve(11), companyId: verve(1), name: "Hydraulics & Drives", decision: "continue",
      initialInvestment: "200.00", additionalCapital: "20.00", remainingCapex: "12.00",
      annualRevenue: "610.00", operatingCosts: "470.00", liquidationValue: "110.00",
      expectedReturnPct: "18.0000", actualReturnPct: "27.0000", riskScore: 3,
      strategicImportance: 10, status: "ongoing", isVerified: true,
    },
    {
      id: verve(12), companyId: verve(1), name: "Precision Components", decision: "continue",
      initialInvestment: "100.00", additionalCapital: "20.00", remainingCapex: "10.00",
      annualRevenue: "370.00", operatingCosts: "285.00", liquidationValue: "62.00",
      expectedReturnPct: "17.0000", actualReturnPct: "25.0000", riskScore: 3,
      strategicImportance: 9, status: "ongoing", isVerified: true,
    },
    {
      id: verve(13), companyId: verve(1), name: "Die Casting Plant", decision: "review",
      initialInvestment: "180.00", additionalCapital: "35.00", remainingCapex: "95.00",
      annualRevenue: "70.00", operatingCosts: "74.00", liquidationValue: "145.00",
      expectedReturnPct: "16.0000", actualReturnPct: "-1.8600", riskScore: 9,
      strategicImportance: 4, status: "ongoing", isVerified: true,
    },
    {
      id: verve(14), companyId: verve(1), name: "Forging Plant", decision: "review",
      initialInvestment: "170.00", additionalCapital: "35.00", remainingCapex: "83.00",
      annualRevenue: "45.00", operatingCosts: "46.00", liquidationValue: "140.00",
      expectedReturnPct: "15.0000", actualReturnPct: "-0.4900", riskScore: 8,
      strategicImportance: 3, status: "ongoing", isVerified: true,
    },
  ],
  loans: [
    {
      id: verve(21), companyId: verve(1), lenderName: "Meridian Industrial Bank",
      principalOutstanding: "300.00", interestRatePct: "9.2500", monthlyRepayment: "4.44",
      maturityDate: "2033-03-07", isSecured: true, collateralDesc: "Hydraulics lines and land", isVerified: true,
    },
    {
      id: verve(22), companyId: verve(1), lenderName: "Cobalt Equipment Finance",
      principalOutstanding: "200.00", interestRatePct: "11.5000", monthlyRepayment: "3.48",
      maturityDate: "2032-03-14", isSecured: true, collateralDesc: "Core components machinery", isVerified: true,
    },
    {
      id: verve(23), companyId: verve(1), lenderName: "Ridgeway Business Credit",
      principalOutstanding: "100.00", interestRatePct: "12.0000", monthlyRepayment: "2.22",
      maturityDate: "2030-03-28", isSecured: false, collateralDesc: null, isVerified: true,
    },
  ],
  covenants: [
    { id: verve(31), loanId: verve(22), metric: "DSCR", operator: "GTE", thresholdValue: "1.2500" },
    { id: verve(32), loanId: verve(21), metric: "DEBT_TO_EQUITY", operator: "LTE", thresholdValue: "1.5000" },
    { id: verve(33), loanId: verve(21), metric: "INTEREST_COVERAGE", operator: "GTE", thresholdValue: "3.0000" },
  ],
};

export const SANDBOX_PRESETS: Record<PresetId, CompanyWorkspaceDTO> = immutable({
  "sample-ev": sampleEV,
  "kova-consumer": kovaConsumer,
  "verve-precision": vervePrecision,
});

export const SOLVED_OVERLAYS: Record<PresetId, SandboxOverlayState> = immutable({
  "sample-ev": {
    survivalControls: { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 25, inventoryCutDays: 0, apStretchDays: 0 },
    projectDecisions: {
      "8969f052-7f04-4885-bce3-5c5de520a796": "exit",
      "7bf8c66d-2113-47ac-9188-17995258f280": "exit",
    },
    debtControls: { rateReductionBps: 600, tenureExtensionMonths: 60, applyFreedCash: true },
    savedScenarios: [], missionDismissed: false,
  },
  "kova-consumer": {
    survivalControls: { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 28, inventoryCutDays: 14, apStretchDays: 7 },
    projectDecisions: { [kova(13)]: "exit" },
    debtControls: { rateReductionBps: 250, tenureExtensionMonths: 36, applyFreedCash: true },
    savedScenarios: [], missionDismissed: false,
  },
  "verve-precision": {
    survivalControls: { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 6, inventoryCutDays: 4, apStretchDays: 0 },
    projectDecisions: { [verve(13)]: "exit", [verve(14)]: "exit" },
    debtControls: { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: true },
    savedScenarios: [], missionDismissed: false,
  },
});
