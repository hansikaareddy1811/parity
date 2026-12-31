import { afterEach, describe, expect, it, vi } from "vitest";
import { extractDocument, mapPdf, MappingError } from "@/ai/extract";
import { readPages } from "@/ai/pdf";
import { asideReason, fiscalLabel, fiscalYearOf } from "@/lib/document-normalization";
import { assessPage } from "@/lib/document-reading";
import { lakhAnswers, lakhReport, printPage, propose, renderReport, score, type StatementPage } from "./setup/reports";

const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("@/ai/client", () => ({ getAIModel: () => ({ provider: "benchmark" }) }));
afterEach(() => { generate.mockReset(); });

const reply = (...records: unknown[]) => generate.mockResolvedValueOnce({ object: { is_verified: false, records } });
const map = (...pages: string[]) => mapPdf({ pages, unreadablePages: [] });
const table = (change: Partial<StatementPage>): StatementPage => ({
  kind: "income_statement", scope: "Consolidated", title: "Statement of Profit and Loss", unit: "(Rs. in lakhs)", years: ["FY 2024-25", "FY 2023-24"],
  rows: [{ field: "revenue", label: "Revenue from operations", cells: ["1,46,000.00", "1,35,000.00"] }], ...change,
});

describe("a four-page annual report in lakhs", () => {
  it("reads 34 of 36 consolidated figures exactly, leaves two for a person and gets none wrong", async () => {
    const file = await renderReport(lakhReport.map(printPage));
    const pages = await readPages(file);
    expect(pages.map(assessPage)).toEqual(["good", "good", "good", "good"]);
    reply(...lakhReport.flatMap((page, index) => [0, 1].map(column => propose(pages, page, index + 1, column))));
    const { records, notes } = await extractDocument(file, "pdf");
    expect(notes).toBeUndefined();
    expect(records).toHaveLength(8);

    const consolidated = records.filter(row => row.fields.scope!.value === "consolidated");
    let exact = 0;
    for (const row of consolidated) {
      const year = row.fields.periodLabel!.value as "FY25" | "FY24";
      const result = score(row, lakhAnswers[row.kind as keyof typeof lakhAnswers][year]);
      // Materials consumed are only part of the cost of goods sold, so a person has to enter that total.
      expect(result, row.kind + " " + year).toMatchObject({ withheld: row.kind === "income_statement" ? ["costOfGoodsSold"] : [], wrong: [] });
      exact += result.exact;
    }
    expect(exact).toBe(34);
    // Only the current consolidated year is offered for confirmation. A reviewer can include the rest.
    expect(records.map(row => asideReason(row, records))).toEqual(
      ["standalone", "standalone", null, "prior_year", null, "prior_year", null, "prior_year"]);
    const loss = consolidated.find(row => row.kind === "income_statement")!.fields.netIncome!;
    expect(loss).toMatchObject({ value: "-23.00", location: expect.stringContaining("page 3"), source: { rawValue: "(2,300.00)", rawUnit: "Lakhs" } });
  });

  it("withholds every figure that a model takes from the wrong column, scope or scale", async () => {
    const pages = lakhReport.map(page => printPage(page).join("\n"));
    const income = lakhReport[2]!;
    reply(propose(pages, income, 3, 0, {
      revenue: "1,35,000.00", // the prior year
      ebitda: "280.00", // converted by the model
      netIncome: "2,300.00", // the parentheses dropped
    }));
    const { records: [record] } = await map(...pages);
    const result = score(record!, lakhAnswers.income_statement.FY25);
    expect(result).toEqual({ exact: 1, withheld: ["revenue", "costOfGoodsSold", "ebitda", "netIncome"], wrong: [] });
    // With nothing left to trust, the whole record is refused.
    reply(propose(pages, income, 3, 0, { revenue: "1,35,000.00", ebitda: "280.00", netIncome: "2,300.00", interestExpense: "1,600.00" }));
    await expect(map(...pages)).rejects.toThrow(MappingError);
  });

  it("rejects a standalone page presented as consolidated", async () => {
    const pages = lakhReport.map(page => printPage(page).join("\n"));
    const claim = propose(pages, lakhReport[0]!, 1, 0);
    claim.fields.scope = { ...claim.fields.scope!, printed: "Consolidated", sourceExcerpt: "Consolidated" };
    reply(claim);
    await expect(map(...pages)).rejects.toThrow(MappingError);
  });
});

describe("printed units, years and numbers", () => {
  it.each([
    ["(Rs. in lakhs)", "1,46,000.00", "1460.00"],
    ["(₹ in Lacs)", "1,46,000", "1460.00"],
    ["(₹ in crore)", "1,460.00", "1460.00"],
    ["(INR Crores)", "1,460", "1460"],
    ["(₹ in millions)", "14,600.00", "1460.00"],
    ["(₹ in thousands)", "1,46,00,000", "1460.00"],
    ["(Amount in ₹)", "14,60,00,00,000", "1460.00"],
  ])("converts %s", async (unit, printed, expected) => {
    const page = table({ unit, rows: [{ field: "revenue", label: "Revenue from operations", cells: [printed, "9"] }] });
    const text = printPage(page).join("\n");
    reply(propose([text], page, 1, 0));
    const { records: [record] } = await map(text);
    expect(record!.fields.revenue).toMatchObject({ value: expected, source: { rawValue: printed } });
  });

  it("keeps printed amounts and waits for a reviewer when the unit is foreign", async () => {
    const page = table({ unit: "(USD in millions)" });
    const text = printPage(page).join("\n");
    reply(propose([text], page, 1, 0));
    const outcome = await map(text).then(({ records }) => records.map(row => row.fields.revenue!.value), error => error);
    if (outcome instanceof Error) expect(outcome).toBeInstanceOf(MappingError);
    else expect(outcome).toEqual([null]);
  });

  it.each([
    ["FY 2024-25", "FY25"], ["2024-25", "FY25"], ["FY25", "FY25"], ["31.03.2025", "FY25"], ["31st March 2025", "FY25"], ["March 31, 2024", "FY24"],
  ])("reads the year in “%s”", (label, expected) => {
    expect(fiscalLabel(fiscalYearOf(label)!)).toBe(expected);
  });
});
