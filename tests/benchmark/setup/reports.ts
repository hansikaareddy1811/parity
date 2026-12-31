import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import type { DraftRecord } from "@/lib/drafts";

// Synthetic annual reports. No figure here comes from a real company.
export type StatementKind = "balance_sheet" | "income_statement" | "cash_flow";
type Row = { field?: string; label: string; cells: string[] };
export interface StatementPage {
  kind: StatementKind;
  scope: "Consolidated" | "Standalone";
  title: string;
  unit: string;
  /** One printed heading per column, newest first. */
  years: string[];
  rows: Row[];
}

const row = (field: string | undefined, label: string, ...cells: string[]): Row => ({ field, label, cells });

/** Lakhs with Indian grouping, note references, a dash for nil and losses in parentheses. */
export const lakhReport: StatementPage[] = [
  {
    kind: "balance_sheet", scope: "Standalone", title: "Balance Sheet as at March 31, 2025", unit: "(Rs. in lakhs)",
    years: ["March 31, 2025", "March 31, 2024"],
    rows: [
      row("cashAndEquivalents", "Cash and cash equivalents", "940.00", "1,410.00"),
      row("totalAssets", "Total assets", "1,75,000.00", "1,49,000.00"),
      row("totalEquity", "Total equity", "52,000.00", "49,500.00"),
    ],
  },
  {
    kind: "balance_sheet", scope: "Consolidated", title: "Balance Sheet as at March 31, 2025", unit: "(Rs. in lakhs)",
    years: ["March 31, 2025", "March 31, 2024"],
    rows: [
      row("inventory", "Inventories", "16,250.00", "14,120.00"),
      row("accountsReceivable", "Trade receivables", "33,120.00", "27,980.50"),
      row("cashAndEquivalents", "Cash and cash equivalents", "1,850.00", "2,750.00"),
      row("currentAssets", "Total current assets", "52,800.00", "46,300.00"),
      row("totalAssets", "Total assets", "2,20,000.00", "1,84,000.00"),
      row("accountsPayable", "Trade payables", "12,000.00", "10,400.00"),
      row("currentLiabilities", "Total current liabilities", "60,000.00", "44,100.00"),
      row("totalDebt", "Total borrowings", "1,30,000.00", "1,03,400.00"),
      row("totalEquity", "Total equity", "40,000.00", "42,300.00"),
    ],
  },
  {
    kind: "income_statement", scope: "Consolidated", title: "Statement of Profit and Loss for the year ended March 31, 2025", unit: "(Rs. in lakhs)",
    years: ["March 31, 2025", "March 31, 2024"],
    rows: [
      row("revenue", "Revenue from operations", "1,46,000.00", "1,35,000.00"),
      row("costOfGoodsSold", "Cost of materials consumed", "91,250.00", "83,700.00"),
      row("ebitda", "EBITDA", "28,000.00", "25,400.00"),
      row("interestExpense", "Finance costs", "16,000.00", "13,200.00"),
      row(undefined, "Exceptional items", "-", "(210.00)"),
      row("netIncome", "Profit/(loss) for the year", "(2,300.00)", "2,600.00"),
    ],
  },
  {
    kind: "cash_flow", scope: "Consolidated", title: "Cash Flow Statement for the year ended March 31, 2025", unit: "(Rs. in lakhs)",
    years: ["March 31, 2025", "March 31, 2024"],
    rows: [
      row("operatingCashFlow", "Net cash from operating activities", "22,500.00", "21,600.00"),
      row("capex", "Purchase of property, plant and equipment", "(34,000.00)", "(29,600.00)"),
      row("openingCash", "Cash and cash equivalents at the beginning of the year", "2,750.00", "3,120.00"),
      row("closingCash", "Cash and cash equivalents at the end of the year", "1,850.00", "2,750.00"),
    ],
  },
];

/** Consolidated answers in crores, worked out by hand from the printed lakhs. */
export const lakhAnswers: Record<StatementKind, Record<"FY25" | "FY24", Record<string, string>>> = {
  balance_sheet: {
    FY25: { inventory: "162.50", accountsReceivable: "331.20", cashAndEquivalents: "18.50", currentAssets: "528.00", totalAssets: "2200.00",
      accountsPayable: "120.00", currentLiabilities: "600.00", totalDebt: "1300.00", totalEquity: "400.00" },
    FY24: { inventory: "141.20", accountsReceivable: "279.81", cashAndEquivalents: "27.50", currentAssets: "463.00", totalAssets: "1840.00",
      accountsPayable: "104.00", currentLiabilities: "441.00", totalDebt: "1034.00", totalEquity: "423.00" },
  },
  income_statement: {
    FY25: { revenue: "1460.00", costOfGoodsSold: "912.50", ebitda: "280.00", interestExpense: "160.00", netIncome: "-23.00" },
    FY24: { revenue: "1350.00", costOfGoodsSold: "837.00", ebitda: "254.00", interestExpense: "132.00", netIncome: "26.00" },
  },
  cash_flow: {
    FY25: { operatingCashFlow: "225.00", capex: "340.00", openingCash: "27.50", closingCash: "18.50" },
    FY24: { operatingCashFlow: "216.00", capex: "296.00", openingCash: "31.20", closingCash: "27.50" },
  },
};

export const printPage = (page: StatementPage) => [
  "Synthetic Mobility Limited", page.scope + " " + page.title, page.unit, "Particulars  " + page.years.join("  "),
  ...page.rows.map(({ label, cells }) => label + "  " + cells.join("  ")),
];

/** A digital PDF with one line of text for each line of the page. */
export const renderReport = (pages: string[][]) => renderToBuffer(createElement(Document, {}, ...pages.map((lines, key) =>
  createElement(Page, { key, size: "A4", style: { padding: 36, fontSize: 9 } },
    ...lines.map((text, line) => createElement(Text, { key: line }, text))))));

/**
 * Stands in for the model. It cites the figures printed in one column, by page and line, so the pipeline has to
 * check every citation against the text it read. `misread` replaces a citation to imitate a model that is wrong.
 */
export function propose(pages: string[], page: StatementPage, at: number, column: number, misread: Record<string, string> = {}) {
  const lines = pages[at - 1]!.split("\n");
  const cite = (printed: string, label: string) => {
    const line = lines.findIndex(text => text.includes(label)) + 1;
    if (!line) throw new Error("Not on the page: " + label);
    return { printed, sourceExcerpt: printed, page: at, line, confidence: "high" as const };
  };
  const year = page.years[column]!;
  return { kind: page.kind, fields: {
    ...Object.fromEntries(Object.keys(emptyFields[page.kind]).map(key => [key, null])),
    unit: cite(page.unit, page.unit), scope: cite(page.scope, page.scope), periodLabel: cite(year, "Particulars"),
    periodStart: null, periodEnd: /[a-z]/i.test(year) && !/^F/i.test(year) ? cite(year, "Particulars") : null,
    ...Object.fromEntries(page.rows.flatMap(({ field, label, cells }) =>
      field ? [[field, cite(misread[field] ?? cells[column]!, label)]] : [])),
  } };
}

const emptyFields: Record<StatementKind, Record<string, null>> = {
  balance_sheet: { cashAndEquivalents: null, currentAssets: null, currentLiabilities: null, inventory: null, accountsReceivable: null,
    accountsPayable: null, totalAssets: null, totalDebt: null, totalEquity: null },
  income_statement: { revenue: null, costOfGoodsSold: null, ebitda: null, netIncome: null, interestExpense: null },
  cash_flow: { operatingCashFlow: null, capex: null, openingCash: null, closingCash: null },
};

/** Count figures that are right, left for a person, or wrong. A wrong figure is the only failure that hides. */
export function score(record: DraftRecord, answers: Record<string, string>) {
  const result = { exact: 0, withheld: [] as string[], wrong: [] as string[] };
  for (const [field, answer] of Object.entries(answers)) {
    const value = record.fields[field]?.value ?? null;
    if (value === null) result.withheld.push(field);
    else if (value === answer) result.exact++;
    else result.wrong.push(`${field}: ${value} instead of ${answer}`);
  }
  return result;
}
