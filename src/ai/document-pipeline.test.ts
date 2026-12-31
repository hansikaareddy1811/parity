import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractDocument, mapPdf, MappingError } from "./extract";
import { readPages, readPdf } from "./pdf";
import { applyUnit } from "@/lib/document-normalization";

const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("./client", () => ({ getAIModel: () => ({ provider: "test" }) }));
afterEach(() => { generate.mockReset(); });

const heading = ["Consolidated Balance Sheet as at March 31, 2025", "(₹ in lakhs)", "Particulars  Note  March 31, 2025  March 31, 2024"];
const page = [...heading,
  "Cash and cash equivalents  8  1,250.00  2,410.50", "Inventories  6  12,34,567.00  9,80,000.00",
  "Trade receivables  7  -  450.00", "Total equity    (11,500.00)  4,200.00"].join("\n");

type Fields = Record<string, unknown>;
const cite = (printed: string, line: number, at = 1, confidence = "high") => ({ printed, sourceExcerpt: printed, page: at, line, confidence });
const sheet = (year: string, fields: Fields, scope: unknown = cite("Consolidated", 1)) => ({ kind: "balance_sheet", fields: {
  unit: cite("₹ in lakhs", 2), scope, periodLabel: cite(year, 3), periodStart: null, periodEnd: cite(year, 3),
  cashAndEquivalents: null, currentAssets: null, currentLiabilities: null, inventory: null, accountsReceivable: null,
  accountsPayable: null, totalAssets: null, totalDebt: null, totalEquity: null, ...fields,
} });
const propose = (...records: unknown[]) => generate.mockResolvedValueOnce({ object: { is_verified: false, records } });
const map = (text = page, extra = {}) => mapPdf({ pages: [text], unreadablePages: [], ...extra });

describe("Units, years and sources", () => {
  it("keeps FY25 and FY24 in separate records and converts lakhs to crores", async () => {
    propose(
      sheet("March 31, 2025", { cashAndEquivalents: cite("1,250.00", 4), inventory: cite("12,34,567.00", 5), totalEquity: cite("(11,500.00)", 7) }),
      sheet("March 31, 2024", { cashAndEquivalents: cite("2,410.50", 4), inventory: cite("9,80,000.00", 5), totalEquity: cite("4,200.00", 7) }),
    );
    const { records } = await map();
    expect(records.map(({ fields }) => [fields.periodLabel!.value, fields.periodEnd!.value, fields.cashAndEquivalents!.value, fields.inventory!.value, fields.totalEquity!.value])).toEqual([
      ["FY25", "2025-03-31", "12.50", "12345.67", "-115.00"], ["FY24", "2024-03-31", "24.11", "9800.00", "42.00"],
    ]);
    expect(records[0]!.fields.totalEquity!.source).toEqual({
      pageNumber: 1, snippet: "Total equity    (11,500.00)  4,200.00", rawValue: "(11,500.00)", rawUnit: "Lakhs", confidence: "high",
    });
    expect(records[0]!.fields).toMatchObject({ unit: { value: "INR crore", source: { rawUnit: "Lakhs" } }, scope: { value: "consolidated" } });
  });

  it("refuses a prior-year amount proposed for the current year but keeps the figures that match", async () => {
    propose(sheet("March 31, 2025", { cashAndEquivalents: cite("1,250.00", 4), inventory: cite("9,80,000.00", 5), accountsReceivable: cite("450.00", 6) }));
    const { fields } = (await map()).records[0]!;
    expect(fields.cashAndEquivalents!.value).toBe("12.50");
    for (const key of ["inventory", "accountsReceivable"]) {
      expect(fields[key]).toMatchObject({ value: null, confidence: "low", sourceExcerpt: "", source: { pageNumber: 1, rawValue: "" } });
    }
  });

  it("tags the scope and unit from the page when the mapper leaves them out", async () => {
    propose({ ...sheet("March 31, 2025", { unit: null, inventory: cite("12,34,567.00", 5) }, null) });
    const { fields } = (await map()).records[0]!;
    expect(fields).toMatchObject({ scope: { value: "consolidated", confidence: "medium" }, unit: { value: "INR crore" }, inventory: { value: "12345.67" } });
  });

  it("labels standalone statements and rejects a scope that contradicts the heading", async () => {
    const text = page.replace("Consolidated", "Standalone");
    propose(sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5) }, cite("Standalone", 1)));
    expect((await map(text)).records[0]!.fields.scope!.value).toBe("standalone");
    propose(sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5) }, cite("Consolidated", 1)));
    await expect(map(text)).rejects.toThrow(MappingError);
  });

  it("keeps the printed amount and waits for a unit when none is printed", async () => {
    propose({ ...sheet("March 31, 2025", { unit: null, inventory: cite("12,34,567.00", 5) }) });
    const { fields } = (await map(page.replace("(₹ in lakhs)", "Audited"))).records[0]!;
    expect(fields).toMatchObject({ unit: { value: null }, inventory: { value: null, source: { rawValue: "12,34,567.00", rawUnit: null } } });
  });

  it("stores capital spending as the amount spent when it is printed as an outflow, before and after a unit correction", async () => {
    const text = ["Consolidated Cash Flow Statement", "(₹ in lakhs)", "Particulars  March 31, 2025",
      "Net cash from operating activities  (1,200.00)", "Purchase of property, plant and equipment  (34,000.00)"].join("\n");
    propose({ kind: "cash_flow", fields: {
      unit: cite("₹ in lakhs", 2), scope: cite("Consolidated", 1), periodLabel: cite("March 31, 2025", 3), periodStart: null, periodEnd: null,
      operatingCashFlow: cite("(1,200.00)", 4), capex: cite("(34,000.00)", 5), openingCash: null, closingCash: null,
    } });
    const [record] = (await map(text)).records;
    expect(record!.fields).toMatchObject({ operatingCashFlow: { value: "-12.00" }, capex: { value: "340.00", source: { rawValue: "(34,000.00)" } } });
    expect(applyUnit(record!, "Millions").fields).toMatchObject({ operatingCashFlow: { value: "-120.00" }, capex: { value: "3400.00" } });
  });

  it("drops an unmatched record, says so and keeps the rest", async () => {
    propose(sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5) }), sheet("March 31, 2024", { inventory: cite("7", 5) }));
    const { records, notes } = await map();
    expect(records).toHaveLength(1);
    expect(notes).toEqual([expect.stringMatching(/1 proposed record did not match/)]);
  });

  it("caps confidence for text read from an image", async () => {
    propose(sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5) }));
    expect((await map(page, { methods: ["ocr"] })).records[0]!.fields.inventory!.confidence).toBe("medium");
  });

  it("reads loan amounts in the printed unit", async () => {
    propose({ kind: "loan", fields: {
      unit: cite("Rs. in Lakhs", 1), lenderName: cite("North Bank", 2), principalOutstanding: cite("4,500.00", 3), interestRatePct: cite("9.5%", 4),
      monthlyRepayment: null, maturityDate: cite("31.03.2030", 5), isSecured: null, collateralDesc: null,
    } });
    const text = "Term loans (Rs. in Lakhs)\nLender North Bank\nPrincipal outstanding 4,500.00\nInterest rate 9.5%\nMaturity 31.03.2030";
    expect((await map(text)).records[0]!.fields).toMatchObject({
      principalOutstanding: { value: "45.00", source: { rawUnit: "Lakhs" } }, interestRatePct: { value: "9.5" }, maturityDate: { value: "2030-03-31" },
    });
  });
});

describe("Long reports and page ranges", () => {
  const filler = "The board reviewed revenue, borrowings and operating cash flow during the year.\n".repeat(40);
  const rows = Array.from({ length: 6 }, () => "Other current assets  1.00  2.00").join("\n");

  it("maps only the pages a reviewer chose and keeps their original numbers", async () => {
    const record = sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5, 3) }, cite("Consolidated", 1, 3));
    Object.assign(record.fields, { unit: cite("₹ in lakhs", 2, 3), periodLabel: cite("March 31, 2025", 3, 3), periodEnd: null });
    propose(record);
    const { records } = await mapPdf({ pages: [filler, filler, page], unreadablePages: [], only: [3] });
    expect(records[0]!.fields.inventory!.location).toBe("PDF page 3, line 5");
    expect(generate.mock.calls[0]![0].prompt).not.toContain("The board reviewed");
  });

  it("focuses on titled statement pages when the full report exceeds one request, and tells the reviewer", async () => {
    const record = sheet("March 31, 2025", { inventory: cite("12,34,567.00", 5, 41) }, cite("Consolidated", 1, 41));
    Object.assign(record.fields, { unit: cite("₹ in lakhs", 2, 41), periodLabel: cite("March 31, 2025", 3, 41), periodEnd: null });
    propose(record);
    const { notes } = await mapPdf({ pages: [...Array(40).fill(filler), page + "\n" + rows], unreadablePages: [] });
    expect(notes).toEqual([expect.stringContaining("Only pages 41 were read")]);
    await expect(mapPdf({ pages: Array(40).fill(filler), unreadablePages: [] })).rejects.toThrow(/page range/);
  });
});

describe("Staged reading of a real file", () => {
  const pdf = (...pages: string[]) => renderToBuffer(createElement(Document, {}, ...pages.map((text, key) =>
    createElement(Page, { key }, createElement(Text, {}, text)))));

  it("fills a page unpdf finds empty from the visual reading and records how each page was read", async () => {
    const file = await pdf(heading[0]!, "");
    expect(await readPages(file)).toHaveLength(2);
    const evidence = await readPdf(file, { pageCount: 2, pages: [{ page: 2, method: "ocr", text: page }] });
    expect(evidence.methods).toEqual(["digital", "ocr"]);
    expect(evidence.pages[1]).toBe(page);
  });

  it("falls back to the PDF.js reading when unpdf cannot open the file", async () => {
    const broken = new TextEncoder().encode("%PDF-1.7 truncated");
    await expect(readPdf(broken)).rejects.toThrow();
    expect((await readPdf(broken, { pageCount: 1, pages: [{ page: 1, method: "pdfjs", text: page }] })).methods).toEqual(["pdfjs"]);
  });

  it("prepares empty statements for manual entry without calling a model", async () => {
    const { records } = await extractDocument(await pdf(""), "pdf", undefined, undefined, { manual: true });
    expect(records.map(row => row.kind)).toEqual(["balance_sheet", "income_statement", "cash_flow"]);
    expect(records[0]!.fields).toMatchObject({ totalAssets: { value: null, location: "Manual entry" }, unit: { value: "INR crore" } });
    expect(generate).not.toHaveBeenCalled();
  });
});
