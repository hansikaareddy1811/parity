import { immutable, SANDBOX_PRESETS } from "./presets";
import type { CompanyWorkspaceDTO, DemoYear, PresetId } from "./types";

// Independent synthetic closes, in INR crores. The same facilities, monthly
// instalments, working-capital assumptions and projects recur in each case.
type Close = {
  cash: string; currentAssets: string; currentLiabilities: string; assets: string;
  debt: string; equity: string; leadPrincipal: string;
  revenue: string; ebitda: string; netIncome: string; interest: string;
  operatingCash: string; capex: string; scheduledPrincipal: string;
  coreRevenue: string; coreCosts: string;
};

const closes: Record<"FY24" | "FY26", Record<PresetId, Close>> = {
  FY24: {
    "sample-ev": {
      cash: "27.50", currentAssets: "537.00", currentLiabilities: "565.00", assets: "1840.00",
      debt: "1034.00", equity: "382.00", leadPrincipal: "334.00",
      revenue: "1350.00", ebitda: "254.00", netIncome: "26.00", interest: "132.00",
      operatingCash: "216.00", capex: "296.00", scheduledPrincipal: "98.00",
      coreRevenue: "780.00", coreCosts: "666.00",
    },
    "kova-consumer": {
      cash: "10.00", currentAssets: "202.00", currentLiabilities: "156.00", assets: "448.00",
      debt: "210.00", equity: "132.00", leadPrincipal: "120.00",
      revenue: "345.00", ebitda: "61.00", netIncome: "20.25", interest: "22.00",
      operatingCash: "43.00", capex: "54.00", scheduledPrincipal: "40.16",
      coreRevenue: "185.00", coreCosts: "142.00",
    },
    "verve-precision": {
      cash: "20.00", currentAssets: "312.00", currentLiabilities: "238.00", assets: "992.00",
      debt: "555.00", equity: "286.00", leadPrincipal: "255.00",
      revenue: "1055.00", ebitda: "208.00", netIncome: "80.25", interest: "57.00",
      operatingCash: "105.00", capex: "204.00", scheduledPrincipal: "64.68",
      coreRevenue: "570.00", coreCosts: "442.00",
    },
  },
  FY26: {
    "sample-ev": {
      cash: "14.50", currentAssets: "524.00", currentLiabilities: "590.00", assets: "2160.00",
      debt: "1240.00", equity: "406.00", leadPrincipal: "540.00",
      revenue: "1520.00", ebitda: "274.00", netIncome: "12.00", interest: "158.00",
      operatingCash: "255.00", capex: "278.00", scheduledPrincipal: "112.00",
      coreRevenue: "950.00", coreCosts: "816.00",
    },
    "kova-consumer": {
      cash: "6.50", currentAssets: "198.50", currentLiabilities: "178.00", assets: "486.00",
      debt: "228.00", equity: "148.00", leadPrincipal: "138.00",
      revenue: "385.00", ebitda: "72.00", netIncome: "25.50", interest: "26.00",
      operatingCash: "53.00", capex: "62.00", scheduledPrincipal: "36.16",
      coreRevenue: "225.00", coreCosts: "171.00",
    },
    "verve-precision": {
      cash: "16.00", currentAssets: "308.00", currentLiabilities: "251.00", assets: "1110.00",
      debt: "580.00", equity: "336.00", leadPrincipal: "280.00",
      revenue: "1155.00", ebitda: "235.00", netIncome: "92.25", interest: "60.00",
      operatingCash: "130.00", capex: "184.00", scheduledPrincipal: "61.68",
      coreRevenue: "670.00", coreCosts: "515.00",
    },
  },
};

const dates = {
  FY24: { periodStart: "2023-04-01", periodEnd: "2024-03-31" },
  FY26: { periodStart: "2025-04-01", periodEnd: "2026-03-31" },
};

function snapshot(id: PresetId, year: keyof typeof closes): CompanyWorkspaceDTO {
  const base = SANDBOX_PRESETS[id];
  const input = closes[year][id];
  const basis = { ...dates[year], unit: "INR crore", scope: "consolidated", source: "Synthetic " + year + " demo" };
  const calendar = basis.periodEnd.slice(0, 4);
  // All 13 week starts fall in April–June. Keep the monthly due days aligned.
  const schedule = base.survivalProfile.weeklyScheduleJson.map(week => ({
    ...week, weekStart: calendar + week.weekStart.slice(4),
  }));
  const createdAt = calendar + "-04-01T00:00:00.000Z";
  const lead = base.loans[0]!.id;
  const core = base.projects[0]!.id;
  return immutable({
    ...base,
    financialStatements: base.financialStatements.map(row => {
      const statement = { ...row, periodLabel: year, createdAt };
      switch (row.statementType) {
        case "balance_sheet": return {
          ...statement, lineItemsJson: basis, cashAndEquivalents: input.cash, currentAssets: input.currentAssets,
          currentLiabilities: input.currentLiabilities, totalAssets: input.assets, totalEquity: input.equity, totalDebt: input.debt,
        };
        case "income_statement": return {
          ...statement, lineItemsJson: { ...basis, costOfGoodsSold: row.lineItemsJson!.costOfGoodsSold },
          revenue: input.revenue, ebitda: input.ebitda, netIncome: input.netIncome, interestExpense: input.interest,
        };
        case "cash_flow": return {
          ...statement, operatingCashFlow: input.operatingCash, capex: input.capex,
          lineItemsJson: { ...basis, scheduledPrincipal: input.scheduledPrincipal, cashInterestDue: input.interest },
        };
      }
    }),
    survivalProfile: { ...base.survivalProfile, startingCash: input.cash, weeklyScheduleJson: schedule },
    loans: base.loans.map(row => row.id === lead ? { ...row, principalOutstanding: input.leadPrincipal } : row),
    projects: base.projects.map(row => row.id === core
      ? { ...row, annualRevenue: input.coreRevenue, operatingCosts: input.coreCosts } : row),
  });
}

const yearlyPresets: Record<DemoYear, typeof SANDBOX_PRESETS> = {
  FY25: SANDBOX_PRESETS,
  FY24: { "sample-ev": snapshot("sample-ev", "FY24"), "kova-consumer": snapshot("kova-consumer", "FY24"),
    "verve-precision": snapshot("verve-precision", "FY24") },
  FY26: { "sample-ev": snapshot("sample-ev", "FY26"), "kova-consumer": snapshot("kova-consumer", "FY26"),
    "verve-precision": snapshot("verve-precision", "FY26") },
};

export function presetForYear(id: PresetId, year: DemoYear) {
  return yearlyPresets[year][id];
}
