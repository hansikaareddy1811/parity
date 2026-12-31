import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as excel } from "@/app/api/export/excel/route";
import { POST as pdf } from "@/app/api/export/pdf/route";
import { repository } from "@/db/repository";
import { num } from "@/lib/format";
import { defaultForecast, emptyPlan } from "@/lib/planning";
import { computeSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { sampleProposals } from "@/sandbox/proposals";
import { presetIds } from "@/sandbox/types";
import { sandboxReport } from "./sections";

beforeEach(() => {
  vi.spyOn(repository, "getWorkspace").mockRejectedValue(new Error("Sandbox exports must not read the store"));
});
afterEach(() => {
  expect(repository.getWorkspace).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

function post(payload: unknown, contentType = "application/json") {
  return new Request("http://localhost/api/export", {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

it.each(presetIds)("exports the %s live projection to both formats with matching figures", async id => {
  const computed = computeSandbox(SANDBOX_PRESETS[id], SOLVED_OVERLAYS[id]);
  const { workspace, debt, survival, portfolio, scorecard } = computed;
  const scenarioName = "Board proposal";
  const payload = { workspace, computed, scenarioName };
  const preview = sandboxReport(computed, scenarioName);
  expect(preview.sections[1]!.summary[1]![1].value).toBe("Beyond 13 weeks");
  expect(preview.sections[3]!.tables[0]!.rows[3]![2]!.value).toBe(0);
  if (id === "sample-ev") expect(preview.sections[3]!.note).toContain("104.00 Cr");

  const xlsx = await excel(post(payload));
  expect(xlsx.status).toBe(200);
  expect(xlsx.headers.get("Cache-Control")).toContain("no-store");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await xlsx.arrayBuffer());
  expect(book.worksheets).toHaveLength(8);
  const [health, schedule, projects, loans] = book.worksheets;
  expect(health!.getCell("A6").value).toBe(scorecard.distressGrade);
  expect(schedule!.getCell("G22").value).toBe(survival.adjustedEndingCash);
  expect(projects!.getCell("E6").value).toBe(portfolio.freedCashFromExits);
  portfolio.projects.forEach((row, index) => {
    expect(projects!.getCell("E" + (10 + index)).value).toBe(row.decision.toUpperCase());
  });
  expect(loans!.getCell("E10").value).toBe(debt.after.totalDebt);
  expect(loans!.getCell("E11").value).toBe(debt.after.monthlyDebtService);
  expect(loans!.getCell("E12").value).toBe(debt.after.dscr);
  expect(loans!.getCell("E13").value).toBe(0);
  const file = await pdf(post(payload));
  expect(file.status).toBe(200);
  const { text, totalPages } = await extractText(new Uint8Array(await file.arrayBuffer()), { mergePages: true });
  expect(totalPages).toBeGreaterThanOrEqual(8);
  for (const value of [workspace.company.name, scenarioName, "CURED", "Beyond 13 weeks",
    num(survival.adjustedEndingCash), num(portfolio.freedCashFromExits), num(debt.after.totalDebt)]) {
    expect(text.replace(/\s+/g, " ")).toContain(value);
  }
}, 20000);

it("prints the visitor's investment plan and forecast in both formats, exactly as the preview shows them", async () => {
  const preset = SANDBOX_PRESETS["sample-ev"];
  const computed = computeSandbox(preset, {
    ...SOLVED_OVERLAYS["sample-ev"], capitalPlan: { ...emptyPlan, minimumCashReserve: "5", proposals: [...sampleProposals] },
    forecast: { ...defaultForecast, horizon: 26, debtBasis: "restructured", planWeek: "2025-04-01" },
  });
  const report = sandboxReport(computed, "Board proposal");
  expect(report.sections[1]!).toMatchObject({ title: "26-Week Survival Plan", sheet: "02_26Wk_Survival" });
  expect(report.sections[1]!.tables[0]!.rows).toHaveLength(26);
  const payload = { workspace: computed.workspace, computed, scenarioName: "Board proposal" };
  const [xlsx, file] = await Promise.all([excel(post(payload)), pdf(post(payload))]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await xlsx.arrayBuffer());
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(report.sections.map(section => section.sheet));
  const { text } = await extractText(new Uint8Array(await file.arrayBuffer()), { mergePages: true });
  for (const { name } of sampleProposals) {
    expect(JSON.stringify(book.worksheets[2]!.getSheetValues())).toContain(name);
    expect(text.replace(/\s+/g, " ")).toContain(name);
  }
  for (const heading of ["Executive Summary", "Historical Performance", "Top Risks & Root Causes", "30 / 60 / 90-Day Action Plan", "Source Documents",
    "Proposal to each lender", "New project allocation", "Recommended strategy", "Assumptions and limitations"]) expect(text).toContain(heading);
}, 20000);

it("recomputes custom controls from the trusted preset, ignoring posted names and totals", async () => {
  const preset = SANDBOX_PRESETS["sample-ev"];
  const computed = computeSandbox(preset);
  computed.overlay.debtControls.tenureExtensionMonths = 12;
  computed.overlay.survivalControls.arTightenDays = 3;
  const expected = computeSandbox(preset, computed.overlay);
  const workspace = { ...preset, company: { ...preset.company, name: "Ignored company" } };
  computed.debt.after.totalDebt = -999;
  const file = await excel(post({ workspace, computed }));
  expect(file.status).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  expect(book.worksheets[0]!.getCell("A3").value).toContain(preset.company.name);
  expect(book.worksheets[1]!.getCell("G22").value).toBe(expected.survival.adjustedEndingCash);
  expect(book.worksheets[3]!.getCell("E10").value).toBe(expected.debt.after.totalDebt);
  expect(book.worksheets[3]!.getCell("E11").value).toBe(expected.debt.after.monthlyDebtService);
});

it("uses the requested demo year even when the posted figures are from another year", async () => {
  const workspace = SANDBOX_PRESETS["sample-ev"];
  const payload = { year: "FY26", workspace, computed: computeSandbox(workspace) };
  const book = new ExcelJS.Workbook();
  const response = await excel(post(payload));
  expect(response.status).toBe(200);
  await book.xlsx.load(await response.arrayBuffer());
  expect(book.worksheets[3]!.getCell("A3").text).toContain("FY26");
  expect(book.worksheets[3]!.getCell("E10").value).toBe(1240);
  expect(book.worksheets[1]!.getCell("B10").text).toBe("2026-04-01");
});

it("rejects malformed JSON, non-demo scopes, oversized requests and invalid or cross-preset decisions", async () => {
  const workspace = SANDBOX_PRESETS["sample-ev"];
  const computed = computeSandbox(workspace);
  const { company } = workspace;
  for (const body of ["{", {}, { workspace, computed: {} },
    { workspace: { company: { ...company, isDemo: false } }, computed },
    { workspace: { company: { ...company, id: "unknown" } }, computed },
    { workspace, computed, scenarioName: "X".repeat(81) },
    { workspace, computed, year: "FY99" },
    { workspace, computed: { overlay: SOLVED_OVERLAYS["verve-precision"] } },
    { workspace, computed: { overlay: { ...computed.overlay, debtControls: { rateReductionBps: 99999 } } } },
  ]) expect((await pdf(post(body))).status).toBe(400);
  expect((await excel(post({}, "text/plain"))).status).toBe(415);
  expect((await pdf(post("x".repeat(270000)))).status).toBe(413);
});
