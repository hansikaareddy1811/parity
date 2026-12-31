import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { extractDocument, mapPdf, MappingError, ParseError } from "@/ai/extract";
import { readPdf } from "@/ai/pdf";
import { gensolDemo } from "@/fixtures/gensol";
import { ReviewError, rowKeys, type DraftRecord } from "@/lib/drafts";
import { prepareProfile, prepareWorkspace } from "@/lib/workspace";
import { createLocalStore } from "./local-store";
import { createLocalRepository, type VerifiedProfile } from "./repository";
import type { ReviewInput } from "./review";

const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("@/ai/client", () => ({ getAIModel: () => ({ provider: "test" }) }));
afterEach(() => { generate.mockReset(); });

const encode = (text: string) => new TextEncoder().encode(text);
const csv = (text: string) => extractDocument(encode(text), "csv");
const header = "lenderName,principalOutstanding,interestRatePct,isSecured,monthlyRepayment,maturityDate,collateralDesc";
const line = "North,100,8.5,yes,3,2032-02-29,Land";
const loanSheet = (entries: string[]) => [header, ...entries].join("\r\n");

describe("Ledger formats and import boundaries", () => {
  it.each([
    ["₹1,23,45,678.90", "12345678.90"],
    ["INR 12,345,678.90", "12345678.90"],
    ["(1,234.50)", "-1234.50"],
    ["−48.70", "-48.70"],
    ["9999999999999999.99", "9999999999999999.99"],
    ["0.00", "0.00"],
    ["", null], ["—", null], ["N/A", null], ["1 234,50", null], ["12,34.56", null],
    ["123 USD", null], ["1e3", null], ["2.4%", null], ["=100+200", null],
  ] as const)("preserves raw %j and separates unambiguous amounts from missing values", async (text, value) => {
    const result = await csv('name,annualRevenue\n"Demo","' + text + '"');
    expect(result.records[0]?.fields.annualRevenue).toMatchObject({
      value, sourceExcerpt: text, confidence: value === null ? "low" : "high",
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it("preserves logical row numbers through BOM, CRLF, reordered columns, escaped names and multiline cells", async () => {
    const result = await csv('\uFEFFprincipalOutstanding,lenderName,collateralDesc\r\n' +
      '0,"A, ""West""","Lot 2\r\nGate 4"\r\n15,銀行,Bay');
    expect(result.records).toHaveLength(2);
    expect(result.records[0]?.fields.lenderName?.value).toBe('A, "West"');
    expect(result.records[0]?.fields.collateralDesc?.value).toMatch(/Lot 2\r?\nGate 4/);
    expect(result.records[1]?.fields.lenderName).toMatchObject({ location: "CSV row 3, lenderName", value: "銀行" });
  });

  it("keeps invalid leap dates and unrecognized flags for review", async () => {
    const result = await csv(loanSheet([line, "South,50,8.5%,maybe,0,2031-02-29,"]));
    expect(result.records[0]?.fields.maturityDate?.value).toBe("2032-02-29");
    expect(result.records[1]?.fields).toMatchObject({
      maturityDate: { value: null, confidence: "low" }, isSecured: { value: null, confidence: "low" },
      interestRatePct: { value: "8.5" }, monthlyRepayment: { value: "0" },
    });
  });

  it("accepts all 500 records at the documented limit and rejects 501 rather than truncating", async () => {
    const rows = Array.from({ length: 500 }, (_, i) => line.replace("North", "Lender " + i));
    const result = await csv(loanSheet(rows));
    expect(result.records).toHaveLength(500);
    expect(result.records.at(-1)?.fields.lenderName?.value).toBe("Lender 499");
    await expect(csv(loanSheet([...rows, line]))).rejects.toThrow(ParseError);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    "name,annualRevenue\nDemo," + "1".repeat(501),
    "name,annualRevenue\nDemo,\0",
    "name,annualRevenue\nDemo,25,000",
    "name,annualRevenue\nDemo,\"25000",
    "name,annualRevenue,annual_revenue\nDemo,0,10",
    "name,Annual revenue (EUR million)\nDemo,2",
    "name,annualRevenue\n,\n,",
  ])("rejects invalid ledger case %# before inference", async text => {
    await expect(csv(text)).rejects.toThrow(ParseError);
    expect(generate).not.toHaveBeenCalled();
  });

  it("refuses a populated column with an empty header instead of dropping its numbers", async () => {
    await expect(csv("name,,annualRevenue\nWest,4800,10")).rejects.toThrow(ParseError);
  });

  async function workbook(format: string, rate = 0.085, rateFormat = "0.00%") {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Debt register");
    sheet.addRow(header.split(","));
    sheet.addRow(["Lender", 120, rate, true, { formula: "1+2", result: 99 }, "2031-07-02", null]);
    sheet.getCell("B2").numFmt = format;
    sheet.getCell("C2").numFmt = rateFormat;
    return extractDocument(new Uint8Array(await book.xlsx.writeBuffer()), "xlsx");
  }

  it("rejects cached formula results and preserves percentage points and worksheet addresses", async () => {
    const ledger = await workbook("#,##0.00");
    expect(ledger.records[0]?.fields).toMatchObject({
      interestRatePct: { value: "8.5", location: "Debt register!C2" },
      monthlyRepayment: { value: null, sourceExcerpt: "=1+2", confidence: "low" },
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it("flags Excel money explicitly formatted in USD instead of reporting a high-confidence INR amount", async () => {
    const ledger = await workbook('"USD "#,##0.00');
    expect(ledger.records[0]?.fields.principalOutstanding).toMatchObject({ value: null, confidence: "low" });
  });

  it("keeps Excel percentage points unchanged when the percent sign is a quoted literal", async () => {
    const result = await workbook("#,##0.00", 8.5, '0.0"%"');
    expect(result.records[0]?.fields.interestRatePct?.value).toBe("8.5");
  });

  it("rejects hidden secondary worksheets without combining or ignoring them", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("One");
    sheet.addRow(header.split(","));
    sheet.addRow(line.split(","));
    book.addWorksheet("Two", { state: "hidden" }).addRow(header.split(","));
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    await expect(extractDocument(bytes, "xlsx")).rejects.toThrow("one ledger worksheet");
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("PDF evidence alignment", () => {
  const cited = (printed: string, page: number, line: number) => ({
    printed, page, line, sourceExcerpt: printed, confidence: "high",
  });
  const cover = "Consolidated FY25 INR crore";
  function proposal(printed: string, page: number, line: number) {
    generate.mockResolvedValueOnce({ object: { is_verified: false, records: [{
      kind: "cash_flow", fields: {
        unit: cited("INR crore", 1, 1), periodLabel: cited("FY25", 1, 1),
        periodStart: null, periodEnd: null, scope: cited("Consolidated", 1, 1),
        operatingCashFlow: cited(printed, page, line), capex: null,
      },
    }] } });
  }

  it("never sends an empty PDF or oversized selected evidence to a model", async () => {
    const file = await renderToBuffer(createElement(Document, {}, createElement(Page, {})));
    await expect(extractDocument(file, "pdf")).rejects.toThrow(ParseError);
    await expect(mapPdf({ pages: ["Operating cash flow 0\n".repeat(5000)], unreadablePages: [] }))
      .rejects.toThrow(MappingError);
    expect(generate).not.toHaveBeenCalled();
  });

  it("accepts printed opening and closing cash only from their own labels", async () => {
    const lines = ["Cash and cash equivalents at the beginning of the year 27.50", "Cash and cash equivalents at the end of the year 18.50"];
    const map = (opening: number, closing: number) => {
      generate.mockResolvedValueOnce({ object: { is_verified: false, records: [{ kind: "cash_flow", fields: {
        unit: cited("INR crore", 1, 1), periodLabel: cited("FY25", 1, 1), periodStart: null, periodEnd: null,
        scope: cited("Consolidated", 1, 1), operatingCashFlow: null, capex: null,
        openingCash: cited("27.50", 2, opening), closingCash: cited("18.50", 2, closing),
      } }] } });
      return mapPdf({ pages: [cover, (opening === 1 ? lines : [...lines].reverse()).join("\n")], unreadablePages: [] });
    };
    expect((await map(1, 2)).records[0]?.fields).toMatchObject({ openingCash: { value: "27.50" }, closingCash: { value: "18.50" } });
    generate.mockResolvedValueOnce({ object: { is_verified: false, records: [{ kind: "cash_flow", fields: {
      unit: cited("INR crore", 1, 1), periodLabel: cited("FY25", 1, 1), periodStart: null, periodEnd: null,
      scope: cited("Consolidated", 1, 1), operatingCashFlow: null, capex: null, closingCash: cited("27.50", 2, 1),
    } }] } });
    await expect(mapPdf({ pages: [cover, lines.join("\n")], unreadablePages: [] })).rejects.toThrow(MappingError);
  });

  it("rejects a valid value cited on the wrong page", async () => {
    proposal("42", 1, 1);
    await expect(mapPdf({ pages: [cover, "Operating cash flow 42"], unreadablePages: [] })).rejects.toThrow(MappingError);
  });

  it("preserves page numbers around a blank middle page and limits mapping to the local text", async () => {
    const file = await renderToBuffer(createElement(Document, {},
      ...[cover, "", "Operating cash flow 0"].map((text, i) =>
        createElement(Page, { key: i }, createElement(Text, {}, text)))));
    const evidence = await readPdf(file);
    expect(evidence.unreadablePages).toEqual([2]);
    proposal("0", 3, 1);
    const result = await mapPdf(evidence);
    expect(result.records[0]?.fields.operatingCashFlow).toMatchObject({ location: "PDF page 3, line 1", value: "0" });
    expect(generate.mock.calls[0]![0].prompt).not.toContain("%PDF");
  });

  it.each([
    ["Operating cash flow 1,200.42", "200.42"],
    ["Operating cash flow 20.00", "20"],
    ["Operating cash flow −₹125", "125"],
    ["Operating cash flow (123.45)", "123.45"],
    ["Operating cash flow 80%", "80"],
    ["Operating cash flow 10 million", "10"],
    ["Operating cash flow USD 99", "99"],
  ])("rejects mismatched numeral, sign or scale in %s", async (text, printed) => {
    proposal(printed, 1, 2);
    await expect(mapPdf({ pages: [cover + "\n" + text], unreadablePages: [] })).rejects.toThrow(MappingError);
  });

  it.each([
    ["unrelated metric", "Capital expenditure 42"],
    ["different fiscal year", "FY24 operating cash flow 42"],
    ["standalone scope", "Standalone operating cash flow 42"],
    ["different unit header", "Cash flow statement (INR lakh)\nOperating cash flow 42"],
    ["ambiguous trailing sign", "Operating cash flow 42-"],
  ])("does not accept a high-confidence OCF citation from %s", async (_, text) => {
    proposal("42", 2, text.split("\n").length);
    const evidence = { pages: [cover, text], unreadablePages: [] };
    await expect(mapPdf(evidence)).rejects.toThrow(MappingError);
  });
});

const companyId = gensolDemo.companies[0]!.id;
const validate = (profile: VerifiedProfile) => !!prepareWorkspace(profile);

async function sandbox() {
  const dir = await mkdtemp(join(tmpdir(), "helios-intake-regression-"));
  onTestFinished(() => rm(dir, { force: true, recursive: true }));
  const repository = createLocalRepository(createLocalStore(join(dir, "db.json")));
  await repository.replaceDemo(gensolDemo);
  const profile = async () => (await repository.getVerifiedProfile(companyId))!;
  const state = async () => ({
    workspace: await repository.getWorkspace(companyId),
    intake: await repository.getIntake(companyId),
  });
  async function stage(entries: string | DraftRecord[]) {
    const isLedger = typeof entries === "string";
    const bytes = encode(isLedger ? entries : JSON.stringify(entries));
    const extraction = isLedger ? await csv(entries) : { records: entries, raw: {}, evidence: [] };
    const documentId = await repository.importDocument(companyId, {
      bytes, fileName: isLedger ? "ledger.csv" : "statements.pdf", format: isLedger ? "csv" : "pdf",
    }, { extraction });
    const intake = (await repository.getIntake(companyId))!;
    const doc = intake.queue.find(item => item.id === documentId)!;
    const input: ReviewInput = { documentId, revision: doc.revision, baseline: intake.baseline, edits: [], confirm: true };
    return { rows: doc.rows, input };
  }
  async function rollback(input: ReviewInput, message: RegExp) {
    const before = await state();
    await expect(repository.review(companyId, input, validate)).rejects.toThrow(message);
    expect(await state()).toEqual(before);
  }
  return { repository, profile, state, stage, rollback };
}

function statements(overrides: Record<string, string> = {}): DraftRecord[] {
  return gensolDemo.financialStatements.map(row => {
    const source = { ...row, ...row.lineItemsJson, ...overrides };
    const fields = Object.fromEntries(rowKeys(row.statementType).map(key => {
      const value = String(Reflect.get(source, key));
      return [key, { value, sourceExcerpt: value, location: "PDF page 1, line 1", confidence: "high" as const }];
    }));
    return { kind: row.statementType, fields };
  });
}

describe("Atomic review and period alignment", () => {
  it("rejects a full statement set whose reporting start is later than its end", async () => {
    const { stage, rollback } = await sandbox();
    const { input } = await stage(statements({ periodStart: "2025-04-01", periodEnd: "2025-03-31" }));
    await rollback(input, /period|date/i);
  });

  it("rejects an earlier reporting year reusing an active year label before overwriting that year", async () => {
    const { stage, repository, profile } = await sandbox();
    const { input } = await stage(statements({
      periodLabel: "FY25", periodStart: "2023-04-01", periodEnd: "2024-03-31", revenue: "1990.00",
    }));
    try {
      await repository.review(companyId, input, validate);
    } catch (error) {
      if (!(error instanceof ReviewError && /period|date|label/i.test(error.message))) throw error;
    }
    const active = prepareWorkspace(await profile());
    expect([active?.periodEnd, active?.statement.revenue]).toEqual(["2025-03-31", "1460.00"]);
  });

  it.each([
    ["lenderName", "  "], ["principalOutstanding", "-0.01"], ["principalOutstanding", "0.001"],
    ["principalOutstanding", "10000000000000000"], ["interestRatePct", "3.33333"],
    ["maturityDate", "2031-02-29"], ["maturityDate", "2025-03-31"], ["isSecured", "maybe"],
  ])("rolls back the entire batch when the last row has %s=%j", async (field, value) => {
    const { stage, rollback } = await sandbox();
    const { input, rows } = await stage(loanSheet([line, line.replace("North", "South")]));
    input.edits.push({ rowId: rows[1]!.id, field, value });
    await rollback(input, /Check/);
  });

  it("refuses cross-document edits with no changes to either draft", async () => {
    const { stage, rollback } = await sandbox();
    const { input } = await stage(loanSheet([line]));
    const { rows } = await stage(loanSheet([line.replace("North", "South")]));
    input.edits.push({ rowId: rows[0]!.id, field: "interestRatePct", value: "0" });
    await rollback(input, /field|row|changed/i);
  });

  it("rejects identical bytes under a new filename and a repeated facility under case and space changes", async () => {
    const { stage, rollback, repository, state } = await sandbox();
    const text = loanSheet([line, line.replace("North", "  NORTH ")]);
    const { input } = await stage(text);
    const before = await state();
    await expect(repository.importDocument(companyId, {
      bytes: encode(text), fileName: randomUUID() + ".csv", format: "csv",
    }, { extraction: await csv(text) })).rejects.toThrow("already");
    expect(await state()).toEqual(before);
    await rollback(input, /Duplicate record/);
  });

  it("updates an existing loan in place, retains covenants and treats a later maturity as distinct", async () => {
    const { repository, stage, profile } = await sandbox();
    const loan = gensolDemo.loans[0]!;
    const existing = line.replace("North", loan.lenderName.toUpperCase()).replace("2032-02-29", loan.maturityDate);
    const { input } = await stage(loanSheet([existing, line.replace("North", loan.lenderName).replace("2032", "2036")]));
    await repository.review(companyId, input, validate);
    const verified = await profile();
    expect(verified.loans).toHaveLength(5);
    expect(verified.loans.find(item => item.id === loan.id)?.principalOutstanding).toBe("100");
    expect(verified.covenants).toEqual(gensolDemo.covenants);
    expect(prepareProfile(verified).debtPosition).toMatchObject({ balanceSheetDebt: "1300.00", loanLedgerDebt: "900.00" });
  });

  it("commits competing confirmations only once and leaves the loser unverified", async () => {
    const { repository, stage, profile, state } = await sandbox();
    const first = await stage(loanSheet([line]));
    const second = await stage(loanSheet([line.replace("North", "South")]));
    const results = await Promise.allSettled([first, second].map(({ input }) => repository.review(companyId, input, validate)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    // A simultaneous writer can see the lock, or the changed profile if the first writer just finished.
    expect(results.find(r => r.status === "rejected")?.reason.message).toMatch(/database is locked|profile changed/);
    const pending = (await state()).intake!.queue;
    expect(pending).toHaveLength(1);
    expect(pending[0]?.rows[0]?.isVerified).toBe(false);
    const stale = first.input.documentId === pending[0]?.id ? first.input : second.input;
    await expect(repository.review(companyId, stale, validate)).rejects.toThrow("profile changed");
    expect(prepareProfile(await profile()).debtPosition).toMatchObject({ balanceSheetDebt: "1300.00", loanLedgerDebt: "1400.00" });
  });

  it.each([
    ["periodStart", "2024-04-02"], ["periodEnd", "2025-03-30"],
    ["periodStart", "2025-03-31"], ["periodStart", "2025-04-01"],
    ["scope", "standalone"], ["unit", "INR lakh"],
  ])("rejects incompatible active cash flow statement with %s=%s", async (field, value) => {
    const { stage, rollback } = await sandbox();
    const { input } = await stage([statements({ [field]: value })[2]!]);
    await rollback(input, /Check/);
  });

  it("refuses duplicate statements without changing the verified opening cash", async () => {
    const { stage, rollback } = await sandbox();
    const { input } = await stage([statements()[0]!, statements({ cashAndEquivalents: "2" })[0]!]);
    await rollback(input, /Duplicate record/);
  });

  it("keeps a matched project's exit decision through a review of negative returns and zero liquidation value", async () => {
    const { stage, repository, profile } = await sandbox();
    const current = gensolDemo.projects[0]!;
    await repository.updateProjectDecision(companyId, current.id, "continue", "exit");
    const keys = rowKeys("project");
    const row = { ...current, name: current.name.toLowerCase(), actualReturnPct: "-0.50", liquidationValue: "0" };
    const { input } = await stage([keys.join(","), keys.map(key => Reflect.get(row, key)).join(",")].join("\n"));
    expect((await profile()).projects[0]?.liquidationValue).toBe(current.liquidationValue);
    await repository.review(companyId, input, validate);
    const verified = await profile();
    expect(verified.projects).toHaveLength(gensolDemo.projects.length);
    expect(verified.projects.find(p => p.id === current.id)).toMatchObject({
      decision: "exit", actualReturnPct: "-0.50", liquidationValue: "0",
    });
  });

  it("resolves FY 25 and FY25 to a single verified income statement for identical reporting dates", async () => {
    const { stage, repository, profile } = await sandbox();
    const { input } = await stage([statements({ periodLabel: "FY 25", revenue: "2010.00" })[1]!]);
    await repository.review(companyId, input, validate);
    const verified = await profile();
    expect({
      count: verified.financialStatements.filter(row => row.statementType === "income_statement").length,
      revenue: prepareWorkspace(verified)?.statement.revenue,
    }).toEqual({ count: 1, revenue: "2010.00" });
  });

  it("does not pair a complete FY26 statement set with the FY25 closing forecast", async () => {
    const { stage, repository, profile } = await sandbox();
    const { input } = await stage(statements({
      periodLabel: "FY26", periodStart: "2025-04-01", periodEnd: "2026-03-31",
    }));
    try {
      await repository.review(companyId, input, validate);
    } catch (error) {
      // Rejecting an inconsistent forecast at confirmation is also a safe outcome.
      if (!(error instanceof ReviewError && /period|schedule|forecast/i.test(error.message))) throw error;
    }
    const active = prepareWorkspace(await profile())!;
    expect(active.survival.weeklyScheduleJson[0]!.weekStart > active.periodEnd).toBe(true);
  });
});
