import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { describe, expect, it } from "vitest";
import { sandboxCopilot, sandboxPrompts } from "@/ai/sandbox-copilot";
import { covenantMultiple, money, num } from "@/lib/format";
import { baselineOverlay, computeSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import type { ComputedSandboxState } from "@/sandbox/types";
import { stampDossier } from "./dossier";
import { renderWorkbook } from "./excel";
import { renderPdf } from "./pdf";
import { display, sandboxReport } from "./sections";

async function roundTrip(state: ComputedSandboxState, name: string, printName = name) {
  const report = stampDossier(sandboxReport(state, name), state.workspace.company.id);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(await renderWorkbook(report)).buffer);
  const { text } = await extractText(await renderPdf(report), { mergePages: false });
  expect(book.worksheets).toHaveLength(8);
  for (const page of text) expect(page).toContain(report.revision);
  // A section can run over several pages. Its number is in the header of each one.
  const pages = report.sections.map(({ number }) => text.filter(page => page.match(/TURNAROUND DOSSIER\s+\/[^/]+\/\s+(\d\d)/)?.[1] === number).join("\n"));
  for (const [index, page] of pages.entries()) {
    const sheet = book.worksheets[index]!;
    expect(sheet.getCell("A4").value).toContain(name);
    expect(sheet.getCell("A" + sheet.rowCount).value).toContain(report.revision);
    // PDF extraction adds whitespace at line breaks in long identifiers.
    if (/\S{43,}/u.test(printName)) expect(page.replace(/\s+/g, "")).toContain(printName);
    else expect(page.replace(/\s+/g, " ")).toContain(printName);
  }
  return { book, pages, report };
}

const preset = SANDBOX_PRESETS["sample-ev"];
const partial = structuredClone(SOLVED_OVERLAYS["sample-ev"]);
partial.debtControls = { applyFreedCash: true, rateReductionBps: 250, tenureExtensionMonths: 59 };
partial.survivalControls = { ...partial.survivalControls, arDelayDays: 91, revenueDropPct: 100 };

describe("Local projection fidelity", () => {
  it.each([
    ["baseline", baselineOverlay()],
    ["partial", partial],
    ["solved", SOLVED_OVERLAYS["sample-ev"]],
  ] as const)("cites and exports the same %s cash, exits and debt outcome", async (name, overlay) => {
    const state = computeSandbox(preset, overlay);
    const before = structuredClone(state);
    const { debt, survival, portfolio } = state;
    const { book, pages } = await roundTrip(state, name);
    const answers = sandboxPrompts.map(question => sandboxCopilot(question, state.workspace, state));
    for (const [index, answer] of answers.entries()) {
      expect(answer).toContain("[Source: " + ["01", "03", "02", "04", "04"][index]);
    }
    for (const [value, sheet, address, answer] of [
      [survival.adjustedEndingCash, 1, "G22", 2],
      [portfolio.freedCashFromExits, 2, "E6", 1],
      [debt.after.totalDebt, 3, "E10", 4],
      [debt.after.monthlyDebtService, 3, "E11", 4],
    ] as const) {
      expect(book.worksheets[sheet]!.getCell(address).value).toBe(value);
      expect(pages[sheet]).toContain(num(value).replace("−", "-"));
      expect(answers[answer]).toContain(money(value));
      expect(answers[4]).toContain(money(value));
    }
    expect(book.worksheets[3]!.getCell("E13").value).toBe(debt.after.breachedCovenants);
    expect(answers[4]!.includes("All three rescue objectives are complete")).toBe(state.isSolved);
    expect(state).toEqual(before);
  }, 30000);

  it("keeps a narrow DSCR breach distinguishable from its limit in every presentation", async () => {
    const state = computeSandbox(preset, partial);
    const covenant = state.debt.covenants.find(row => row.metric === "DSCR")!;
    expect(covenant).toMatchObject({ afterValue: 1.2493, threshold: 1.25, afterStatus: "breach" });
    const answer = (prompt: string) => sandboxCopilot(prompt, state.workspace, state);
    expect(answer("Covenants?")).toContain("1.2493× vs minimum 1.25×");
    expect(answer("DSCR?")).toContain("1.2493×");
    expect(answer("Turnaround impact?")).toContain("1.2493×");
    const { book, pages, report } = await roundTrip(state, "Restructuring");
    expect(display(report.sections[3]!.tables[2]!.rows[0]![4]!)).toBe("1.2493×");
    expect(pages[3]).toContain("1.2493×");
    const xlsx = book.worksheets[3]!.getCell("E12");
    expect(xlsx.value).toBe(covenant.afterValue);
    expect(xlsx.numFmt).toBe('0.0000"×"');
  }, 30000);

  it("preserves precise thresholds and respects engine verdicts in rounded ties", () => {
    expect(covenantMultiple(1.2501)).toBe("1.2501×");
    expect(covenantMultiple(1.25, 1.25, "GTE")).toBe("<1.2500×");
    expect(covenantMultiple(1.25, 1.25, "LTE")).toBe(">1.2500×");
    expect(covenantMultiple(1.25, 1.25)).toBe("1.25×");
    expect(covenantMultiple(null, 1.25, "GTE")).toBe("—");
  });

  it("preserves international and maximum-length labels on consecutive exports", async () => {
    const state = computeSandbox(SANDBOX_PRESETS["kova-consumer"]);
    const label = "Łódź · Česko · सूर्य ऊर्जा · ₹50";
    for (const name of [label, "W".repeat(80), "Ł".repeat(80), label]) {
      await roundTrip(state, name);
    }
    await roundTrip(state, "東京", "[U+6771][U+4EAC]");
  }, 30000);
});
