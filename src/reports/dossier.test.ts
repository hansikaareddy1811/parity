import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { GET as excel } from "@/app/api/export/excel/route";
import { GET as pdf } from "@/app/api/export/pdf/route";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository, repository } from "@/db/repository";
import { gensolDemo } from "@/fixtures/gensol";
import { getActiveCompanyData } from "@/lib/workspace";
import { createDossier } from "./dossier";

// These fixtures exercise post-authentication behavior with a disposable repository.
vi.mock("@/lib/session", () => ({
  getViewer: async () => ({ id: "fixture", email: "test@example.invalid" }),
  privateRepository: async () => repository,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

let local: ReturnType<typeof createLocalRepository>;
const company = gensolDemo.companies[0]!.id;
const request = (query = "") => new Request("http://localhost/api/export/pdf" + query);

beforeEach(async () => {
  const folder = await mkdtemp(join(tmpdir(), "helios-reports-"));
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await rm(folder, { recursive: true, force: true });
  });
  local = createLocalRepository(createLocalStore(join(folder, "db.json")));
  await local.replaceDemo(gensolDemo);
  vi.spyOn(repository, "getWorkspace").mockImplementation(local.getWorkspace);
});

async function preview(scenarioId?: string) {
  const workspace = await getActiveCompanyData();
  if (!workspace) throw new Error("Expected a complete workspace");
  const report = createDossier(workspace, scenarioId);
  if (!report) throw new Error("Expected a valid report");
  return report;
}

it("reports the baseline before any scenarios are saved and rejects invalid scopes and stale revisions", async () => {
  const report = await preview();
  expect(report.scenarioId).toBe("baseline");
  expect(report.sections[1]!.tables[0]!.rows).toHaveLength(13);
  expect(report.sections[1]!.summary[1]![1].value).toBe("Week 9");
  expect((await pdf(request("?scenarioId=" + randomUUID()))).status).toBe(404);
  expect((await excel(request("?companyId=" + randomUUID()))).status).toBe(400);
  expect((await pdf(request("?scenarioId=baseline&scenarioId=baseline"))).status).toBe(400);
  await local.updateProjectDecision(company, gensolDemo.projects[3]!.id, "review", "exit");
  expect((await excel(request("?revision=" + report.revision))).status).toBe(409);
  vi.mocked(repository.getWorkspace).mockResolvedValueOnce(null);
  expect((await pdf(request())).status).toBe(409);
});

it("exports the current verified exits and saved terms to both files from the preview revision", async () => {
  await local.saveScenario(company, () => ({
    name: "Lender proposal",
    assumptionsJson: {
      rateReductionBps: 175, tenureExtensionMonths: 12,
      applyFreedCash: true, principalPaydownFromCash: 0,
    },
    computedImpactJson: { totalDebt: -999 },
  }));
  for (const project of gensolDemo.projects.slice(3)) {
    await local.updateProjectDecision(company, project.id, project.decision, "exit");
  }
  const report = await preview();
  expect(report.scenario).toBe("Lender proposal");
  expect((await preview("baseline")).revision).not.toBe(report.revision);
  const debt = report.sections[3]!;
  expect(debt.summary[2]![1].value).toBe(109.5);
  // The DSCR uses the unrounded monthly annuity of 20.95310342125 Cr.
  expect(debt.tables[0]!.rows.slice(0, 4).map((row) => row[2]!.value)).toEqual([1190.5, 20.95, 0.8949, 2]);
  const query = "?scenarioId=" + report.scenarioId + "&revision=" + report.revision;
  const file = await pdf(request(query));
  expect(file.status).toBe(200);
  expect(file.headers.get("Content-Disposition")).toContain("turnaround-dossier.pdf");
  expect(file.headers.get("Content-Type")).toBe("application/pdf");
  expect(file.headers.get("Cache-Control")).toContain("no-store");
  const bytes = new Uint8Array(await file.arrayBuffer());
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  const { text, totalPages } = await extractText(bytes, { mergePages: true });
  expect(totalPages).toBeGreaterThanOrEqual(8);
  for (const title of report.sections.map((section) => section.title)) expect(text).toContain(title);
  for (const item of ["Lender proposal", "Synthetic demo".toUpperCase(), "1,190.50", "20.95", "CURED", report.revision]) {
    expect(text).toContain(item);
  }
  const workbook = new ExcelJS.Workbook();
  const xlsx = await excel(request(query));
  expect(xlsx.status).toBe(200);
  expect(xlsx.headers.get("Content-Disposition")).toContain("turnaround-dossier.xlsx");
  await workbook.xlsx.load(await xlsx.arrayBuffer());
  expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
    "01_Executive_Summary", "02_13Wk_Survival", "03_Project_Portfolio", "04_Debt_Restructuring",
    "05_Historical_Trends", "06_Risks", "07_Action_Plan", "08_Sources",
  ]);
  for (const sheet of workbook.worksheets) {
    expect(sheet.getCell("A4").value).toContain(report.scenario);
    expect(sheet.getCell("A" + sheet.rowCount).value).toContain(report.revision);
  }
  expect(workbook.worksheets[1]!.getCell("G22").value).toBe(-13.8);
  expect(workbook.worksheets[2]!.getCell("E6").value).toBe(109.5);
  expect(workbook.worksheets[3]!.getCell("E10").value).toBe(1190.5);
  expect(workbook.worksheets[3]!.getCell("E10").numFmt).toContain("₹");
  expect(workbook.worksheets[3]!.getCell("E11").value).toBe(20.95);
  expect(workbook.worksheets[3]!.getCell("E13").value).toBe(2);
}, 20000);
