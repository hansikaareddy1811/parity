import ExcelJS from "exceljs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gensolDemo } from "@/fixtures/gensol";
import { fieldLabel, rowKeys } from "@/lib/drafts";
import { extractDocument, mapPdf, MappingError, ParseError } from "./extract";

const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("./client", () => ({ getAIModel: () => ({ provider: "test" }) }));
afterEach(() => { generate.mockReset(); });

describe("Ledger column and unit evidence", () => {
  const csv = (text: string) => extractDocument(new TextEncoder().encode(text), "csv");

  it("allows empty spacers but checks populated cells in every row, including a late zero", async () => {
    const text = "name,   ,annualRevenue\nEast,,80";
    const ledger = await csv(text);
    expect(ledger.records[0]?.fields.annualRevenue?.value).toBe("80");
    await expect(csv(text + "\nWest,0,55")).rejects.toThrow(ParseError);
    expect(generate).not.toHaveBeenCalled();
  });

  it("rejects an unnamed XLSX column containing a formula, even without a cached result", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Projects");
    sheet.addRow(["name", null, "annualRevenue"]);
    sheet.addRow(["North", { formula: "1+1" }, 22]);
    await expect(extractDocument(new Uint8Array(await workbook.xlsx.writeBuffer()), "xlsx"))
      .rejects.toThrow(ParseError);
  });

  async function loan(amountFormat: string, rateFormat: string, rate = 8.5) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Loans");
    sheet.addRow(["lenderName", "principalOutstanding", "interestRatePct"]);
    sheet.addRow(["Bank", 1234, rate]);
    sheet.getCell("B2").numFmt = amountFormat;
    sheet.getCell("C2").numFmt = rateFormat;
    return extractDocument(new Uint8Array(await workbook.xlsx.writeBuffer()), "xlsx");
  }

  it.each(['"EUR "#,##0', "[$$-409]#,##0", "£0.00", '0.00" lakh"', "#,##0,,", "0%"])(
    "requires review for %s while preserving the original format and number", async format => {
      const ledger = await loan(format, "General");
      expect(ledger.records[0]?.fields.principalOutstanding).toMatchObject({ value: null, confidence: "low" });
      expect(ledger.evidence).toContainEqual(expect.objectContaining({ original: 1234, format, location: "Loans!B2" }));
    },
  );

  it("refuses escaped percent formats before ExcelJS strips the escape", async () => {
    await expect(loan('"INR "#,##0.00', "0.0\\%")).rejects.toThrow("quoted percent sign");
  });

  it.each([
    ['"INR "#,##0.00', "General", 8.5],
    ["[$₹-4009]#,##0.00", '0.0"%"', 8.5],
    ["[$INR-409]0.00", '0.0"%";[Red]0.0%', 8.5],
    ["₹#,##0.00", "0.0%;[Red](0.0%)", 0.085],
  ] as const)("accepts INR format %s and preserves the displayed rate with %s", async (format, rateFormat, rate) => {
    const ledger = await loan(format, rateFormat, rate);
    expect(ledger.records[0]?.fields).toMatchObject({
      principalOutstanding: { value: "1234", confidence: "high" },
      interestRatePct: { value: "8.5", confidence: "high" },
    });
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("Statement headings and field identity", () => {
  const cite = (printed: string, page: number, line = 1, sourceExcerpt = printed) => ({
    printed, page, line, sourceExcerpt, confidence: "high",
  });

  function cashFlow(page: string) {
    generate.mockResolvedValueOnce({ object: { is_verified: false, records: [{ kind: "cash_flow", fields: {
      unit: cite("INR crore", 1), scope: cite("Consolidated", 1), periodLabel: cite("FY25", 1),
      periodStart: null, periodEnd: null, capex: null,
      operatingCashFlow: cite("42", 2, page.split("\n").length),
    } }] } });
    return mapPdf({ pages: ["Consolidated FY25 INR crore", page], unreadablePages: [] });
  }

  it.each([
    "Standalone statements\nOperating cash flow 42",
    "FY 2024\nOperating cash flow 42",
    "FY25 FY24\nOperating cash flow 42",
    "USD million\nSchedule\nNote 1\nNote 2\nOperating cash flow 42",
    "Cash flow statement (INR lakhs)\nOperating cash flow 42",
    "Operating cash flow 41 Capital expenditure 42",
    "Operating cash flow 42−",
    "Operating cash flow 42 56",
  ])("rejects conflicting or ambiguous observation %#", async page => {
    await expect(cashFlow(page)).rejects.toThrow(MappingError);
  });

  it.each([
    "FY 2025\nNet cash generated from operating activities 42",
    "INR lakh\nConsolidated FY25 INR crore\nCash from operations 42",
    "Operating cash flow\n42",
  ])("recognizes the applicable heading and metric for case %#", async page => {
    expect((await cashFlow(page)).records[0]?.fields.operatingCashFlow?.value).toBe("42");
  });

  it("supports all three annual statements with split FY26 headings, one field per page", async () => {
    const pages: string[] = [];
    const records = gensolDemo.financialStatements.map(row => {
      const values = {
        ...row, ...row.lineItemsJson, periodLabel: "FY26", periodStart: "2025-04-01",
        periodEnd: "2026-03-31", scope: "Consolidated",
      };
      const fields = Object.fromEntries(rowKeys(row.statementType).map(key => {
        const printed = String(Reflect.get(values, key));
        const line = "FY26 " + fieldLabel(key) + " " + printed;
        return [key, cite(printed, pages.push(line), 1, line)];
      }));
      return { kind: row.statementType, fields };
    });
    generate.mockResolvedValueOnce({ object: { is_verified: false, records } });
    const result = await mapPdf({ pages, unreadablePages: [] });
    expect(result.records).toHaveLength(3);
    for (const [i, record] of result.records.entries()) {
      for (const [key, cell] of Object.entries(record.fields)) {
        const source = records[i]!.fields[key]!;
        expect(cell).toMatchObject({
          value: key === "scope" ? "consolidated" : source.printed,
          location: "PDF page " + source.page + ", line 1", sourceExcerpt: source.sourceExcerpt,
        });
      }
    }
  });
});
