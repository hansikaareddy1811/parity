import { describe, expect, it } from "vitest";
import {
  applyUnit, asideReason, cellForYear, convertToCrores, detectPeriods, detectScope, detectUnit, fiscalDates, fiscalYearOf,
  parseAmount, readHeadings, roundsToZero, splitRow, unitOf, type RawUnit,
} from "./document-normalization";
import type { DraftRecord } from "./drafts";

describe("Printed amounts", () => {
  it.each([
    ["1,25,000.50", "125000.50"], ["12,34,567", "1234567"], ["1,23,45,678.90", "12345678.90"],
    ["12,345,678.90", "12345678.90"], ["1250", "1250"], ["0.00", "0.00"],
    ["₹1,25,000", "125000"], ["₹ 1,25,000", "125000"], ["Rs. 4,500.25", "4500.25"], ["Rs 900", "900"], ["INR 12,34,567", "1234567"],
    ["Rs. 5,000/-", "5000"],
    ["(115.00)", "-115.00"], ["( 1,15,000 )", "-115000"], ["₹(115.00)", "-115.00"], ["(₹115.00)", "-115.00"],
    ["-48.70", "-48.70"], ["−48.70", "-48.70"], ["–48.70", "-48.70"], ["-₹125", "-125"],
  ])("reads %j as %s", (text, value) => expect(parseAmount(text)).toBe(value));

  it.each(["", "-", "—", "Nil", "N/A", "12,34.56", "1,2,3", "1 234", "42-", "-(115)", "(115", "USD 99", "80%", "1e3", "=1+2"])(
    "keeps %j unavailable instead of guessing or returning zero", text => expect(parseAmount(text)).toBeNull());
});

describe("Conversion to crores", () => {
  it.each<[string, RawUnit, string]>([
    ["1250000000", "Rupees", "125.00"], ["12345678.90", "Rupees", "1.23"],
    ["1250000", "Thousands", "125.00"], ["12500.50", "Lakhs", "125.01"], ["-11500", "Lakhs", "-115.00"],
    ["1250", "Millions", "125.00"], ["125.5", "Crores", "125.5"], ["125.678", "Crores", "125.68"],
    ["999999999999999999", "Rupees", "100000000000.00"], ["0", "Lakhs", "0.00"],
  ])("converts %s %s to %s", (amount, unit, crores) => expect(convertToCrores(amount, unit)).toBe(crores));

  it("flags a real amount that would otherwise be shown as zero", () => {
    expect(roundsToZero("30,000", "Rupees")).toBe(true);
    expect(roundsToZero("0", "Rupees")).toBe(false);
    expect(roundsToZero("30,000", "Lakhs")).toBe(false);
  });
});

describe("Unit headings", () => {
  it.each<[string, RawUnit | "other"]>([
    ["(₹ in lakhs)", "Lakhs"], ["(Rs. in Lacs)", "Lakhs"], ["Amounts in ₹ Crores", "Crores"], ["INR crore", "Crores"], ["₹ Cr", "Crores"],
    ["(₹ in millions)", "Millions"], ["Rs. in Mn", "Millions"], ["(₹ in thousands)", "Thousands"], ["₹ in '000", "Thousands"], ["Rs. ’000s", "Thousands"],
    ["(All amounts in ₹)", "Rupees"], ["(Amount in Rs.)", "Rupees"], ["(in ₹)", "Rupees"], ["All amounts are in Indian Rupees", "Rupees"],
    ["All amounts in INR lakhs, unless stated otherwise", "Lakhs"], ["USD million", "other"], ["₹ in billions", "other"],
  ])("reads %j as %s", (text, unit) => expect(detectUnit(text)).toBe(unit));

  it.each(["The company repaid ₹5 crore in March", "a loan of Rs. 12.5 lakhs", "Operating cash flow 10 million", "Earnings per equity share (in ₹)", "Total assets"])(
    "does not rescale a table because of %j", text => expect(detectUnit(text)).toBeNull());
});

describe("Scope and period headings", () => {
  it("separates consolidated and standalone statements, and leaves a combined cover undecided", () => {
    expect(detectScope("Consolidated Balance Sheet as at March 31, 2025")).toBe("consolidated");
    expect(detectScope("STANDALONE STATEMENT OF PROFIT AND LOSS")).toBe("standalone");
    expect(detectScope("Notes to the unconsolidated accounts")).toBe("standalone");
    expect(detectScope("Standalone and Consolidated Financial Statements")).toBeNull();
    expect(detectScope("Balance Sheet")).toBeNull();
  });

  it.each([
    ["FY25", 2025], ["FY 2025", 2025], ["FY2024-25", 2025], ["FY 24-25", 2025], ["2024-25", 2025], ["2024–2025", 2025],
    ["As at March 31, 2025", 2025], ["Year ended 31st March, 2025", 2025], ["31.03.2025", 2025], ["31-Mar-25", 2025], ["25", 2025],
    ["31 December 2024", null], ["Particulars", null], ["12 Marketable 45", null],
  ])("reads the fiscal year in %j", (text, year) => expect(fiscalYearOf(text)).toBe(year));

  it("follows the company's own year end", () => {
    expect(fiscalYearOf("31 December 2024", 12)).toBe(2024);
    expect(fiscalDates(2025, "03-31")).toEqual({ periodStart: "2024-04-01", periodEnd: "2025-03-31" });
    expect(fiscalDates(2024, "02-28")).toEqual({ periodStart: "2023-03-01", periodEnd: "2024-02-29" });
  });

  it("lists column headings in reading order", () => {
    expect(detectPeriods("Particulars  Note  As at March 31, 2025  As at March 31, 2024").map(p => p.fiscalYear)).toEqual([2025, 2024]);
    expect(detectPeriods("31.03.2025 31.12.2024 31.03.2024").map(p => p.fiscalYear)).toEqual([2025, null, 2024]);
    expect(detectPeriods("Particulars Note 2025 2024").map(p => p.fiscalYear)).toEqual([2025, 2024]);
  });
});

describe("Year columns", () => {
  const read = (page: string, year: number | null, line = page.split("\n").length) =>
    cellForYear(splitRow(page.split("\n")[line - 1]!), readHeadings([page]).get("1:" + line)!, year);
  const table = "Particulars  Note  FY25  FY24\nRevenue from operations  24  1,234.50  1,100.20";

  it("takes each year from its own column and skips the note number", () => {
    expect(read(table, 2025)).toBe("1,234.50");
    expect(read(table, 2024)).toBe("1,100.20");
    expect(read(table, 2023)).toBeNull();
    expect(read(table, null)).toBeNull();
  });

  it("works when the prior year is printed first", () => {
    expect(read("2023-24  2024-25\nTotal assets  (90)  120", 2025)).toBe("120");
    expect(read("2023-24  2024-25\nTotal assets  (90)  120", 2024)).toBe("(90)");
  });

  it.each([
    ["a missing current-year amount", "FY25 FY24\nInventories 80.10"],
    ["an extra amount", "FY25 FY24\nInventories 80.10 70.20 60.30"],
    ["quarter and year columns that share a year end", "31.03.2025 31.12.2024 31.03.2025\nRevenue from operations 10.50 11.50 42.50"],
  ])("returns nothing for %s", (_, page) => expect(read(page, 2025)).toBeNull());

  it("keeps a dashed cell in place so the prior year cannot slide into it", () => {
    expect(read("FY25 FY24\nInventories  -  70.20", 2025)).toBe("-");
    expect(parseAmount(read("FY25 FY24\nInventories  -  70.20", 2025)!)).toBeNull();
    expect(read("FY25 FY24\nInventories  -  70.20", 2024)).toBe("70.20");
  });

  it("joins headings printed on separate lines and reads a date range as one period", () => {
    expect(read("March 31, 2025\nMarch 31, 2024\nInventories 80.10 70.20", 2024)).toBe("70.20");
    expect(read("For the period 1 April 2024 to 31 March 2025\nInventories 80.10", 2025)).toBe("80.10");
  });

  it("ignores sentences and applies units per page heading", () => {
    const headings = readHeadings(["Consolidated Balance Sheet as at March 31, 2025\n(₹ in lakhs)\nIn FY24 the group repaid ₹5 crore of its older borrowings.\nTotal assets 500.25"]);
    const basis = headings.get("1:4")!;
    expect([basis.unit?.value, basis.scope?.value, basis.columns.map(p => p.fiscalYear)]).toEqual(["Lakhs", "consolidated", [2025]]);
  });
});

function record(label: string, scope: string, value: string | null, rawUnit: RawUnit | null = "Lakhs", rawValue = "12,500"): DraftRecord {
  const cell = (text: string | null) => ({ value: text, sourceExcerpt: "", location: "", confidence: "high" as const });
  return { kind: "income_statement", fields: {
    periodLabel: cell(label), scope: cell(scope), unit: cell(rawUnit && "INR crore"),
    revenue: { ...cell(value), source: { pageNumber: 4, snippet: "", rawValue, rawUnit, confidence: "high" } },
    ebitda: { ...cell("9.99"), corrected: true, source: { pageNumber: 4, snippet: "", rawValue: "700", rawUnit, confidence: "high" } },
  } };
}

it("converts again from the printed amount when the unit changes and leaves a reviewer's figure alone", () => {
  const row = record("FY25", "consolidated", "125.00");
  const next = applyUnit(row, "Millions");
  expect(next.fields.revenue).toMatchObject({ value: "1250.00", source: { rawValue: "12,500", rawUnit: "Millions" } });
  expect(next.fields.ebitda!.value).toBe("9.99");
  expect(applyUnit(next, "Lakhs").fields.revenue!.value).toBe("125.00");
  expect([unitOf(row), unitOf(next)]).toEqual(["Lakhs", "Millions"]);
  expect(applyUnit(record("FY25", "consolidated", null, null), "Crores").fields).toMatchObject({ revenue: { value: "12500" }, unit: { value: "INR crore" } });
});

it("sets prior-year and standalone records aside only when a better record exists", () => {
  const current = record("FY25", "consolidated", "1");
  const prior = record("FY24", "consolidated", "2");
  const alone = record("FY25", "standalone", "3");
  const rows = [current, prior, alone];
  expect(rows.map(row => asideReason(row, rows))).toEqual([null, "prior_year", "standalone"]);
  expect(asideReason(alone, [alone])).toBeNull();
  expect(asideReason(prior, [prior])).toBeNull();
});
