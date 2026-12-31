import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { saveCapitalPlan, updateProjectDecision } from "@/app/actions/capital";
import { confirmForecast, reconcileDebt, reviewDocument } from "@/app/actions/data";
import { saveDebtScenario } from "@/app/actions/debt";
import { saveTurnaroundPlan } from "@/app/actions/survival";
import { POST } from "@/app/api/upload/route";
import { readPages } from "@/ai/pdf";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository, repository as shared } from "@/db/repository";
import { prefillForecast } from "@/engine/forecast";
import { simulateAvailableDebt } from "@/engine/partial";
import { gensolDemo } from "@/fixtures/gensol";
import { forecastRecords } from "@/lib/outlook";
import { emptyPlan, emptyTurnaround, noTerms } from "@/lib/planning";
import { workspaceTurnaround } from "@/lib/turnaround";
import { getActiveCompanyData } from "@/lib/workspace";
import { createDossier } from "@/reports/dossier";
import { renderWorkbook } from "@/reports/excel";
import { renderPdf } from "@/reports/pdf";
import { lakhReport, printPage, propose, renderReport } from "./setup/reports";
import { open, records } from "./setup/company";

const generate = vi.hoisted(() => vi.fn());
const active = vi.hoisted(() => ({ repository: null as unknown }));
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("@/lib/session", () => ({
  getViewer: async () => ({ id: "benchmark", email: "benchmark@example.invalid" }), privateRepository: async () => active.repository,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const companyId = gensolDemo.companies[0]!.id;
const ok = { ok: true };

/** An empty private company in its own temporary file. Nothing here can reach a configured database. */
async function emptyCompany() {
  const folder = await mkdtemp(join(tmpdir(), "parity-benchmark-"));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    generate.mockReset();
    await rm(folder, { recursive: true, force: true });
  });
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("AI_PROVIDER", "ollama");
  vi.stubEnv("AI_BASE_URL", "");
  const store = createLocalStore(join(folder, "db.json"));
  const repo = createLocalRepository(store);
  await repo.replaceDemo({ ...gensolDemo, financialStatements: [], survivalProfiles: [], projects: [], loans: [], covenants: [] });
  await store.update(db => { db.companies[0]!.isDemo = false; });
  active.repository = repo;
  expect(repo).not.toBe(shared);
  return repo;
}

async function upload(name: string, type: string, bytes: Uint8Array | string) {
  const body = new FormData();
  for (const [key, value] of Object.entries({ companyId, provider: "ollama" })) body.set(key, value);
  body.set("file", new File([typeof bytes === "string" ? bytes : Uint8Array.from(bytes)], name, { type }));
  return POST(new Request("http://localhost/api/upload", { method: "POST", body }));
}
const current = async () => (await getActiveCompanyData(companyId))!;

describe("one messy annual report from upload to board pack", () => {
  it("keeps every module on the same confirmed figures", async () => {
    const repo = await emptyCompany();
    const pdf = await renderReport(lakhReport.map(printPage));
    const pages = await readPages(pdf);
    generate.mockResolvedValueOnce({ object: { is_verified: false,
      records: lakhReport.flatMap((page, index) => [0, 1].map(column => propose(pages, page, index + 1, column))) } });
    expect((await upload("annual-report.pdf", "application/pdf", pdf)).status).toBe(200);

    // 00 DATA: confirm both consolidated years. A person supplies the cost total and the opening dates.
    const intake = (await repo.getIntake(companyId))!;
    const [report] = intake.queue;
    const standalone = report!.rows.filter(row => row.fields.scope!.value === "standalone").map(row => row.id);
    const included = report!.rows.filter(row => !standalone.includes(row.id));
    const edits = included.flatMap(row => {
      const latest = row.fields.periodLabel!.value === "FY25";
      const values: Record<string, string> = { periodStart: latest ? "2024-04-01" : "2023-04-01" };
      if (row.kind === "income_statement") values.costOfGoodsSold = latest ? "912.50" : "837.00";
      return Object.entries(values).map(([field, value]) => ({ rowId: row.id, field, value }));
    });
    expect((await current()).completeness.completed).toBe(0);
    expect(await reviewDocument(companyId, {
      documentId: report!.id, revision: report!.revision, baseline: intake.baseline, edits, excluded: standalone, confirm: true,
    })).toEqual(ok);

    // A ledger that omits one facility, then a project ledger.
    const ledgers = [
      ["loans.csv", "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nNorth Bank,900,11.5,18,2030-03-31,yes,Plant\nWest Finance,355,13,9,2028-09-30,no,"],
      ["projects.csv", "name,initialInvestment,additionalCapital,annualRevenue,operatingCosts,remainingCapex,expectedReturnPct,actualReturnPct,liquidationValue,riskScore,strategicImportance,status\nCharging Hubs,180,10,40,48,20,18,-4,60,8,4,ongoing\nSolar EPC,120,0,160,110,0,16,24,90,3,9,ongoing"],
    ] as const;
    for (const [name, csv] of ledgers) {
      expect((await upload(name, "text/csv", csv)).status).toBe(200);
      const { queue, baseline } = (await repo.getIntake(companyId))!;
      const draft = queue.find(row => row.fileName === name)!;
      expect(await reviewDocument(companyId, { documentId: draft.id, revision: draft.revision, baseline, edits: [], confirm: true })).toEqual(ok);
    }
    let data = await current();
    expect(data).toMatchObject({ periodLabel: "FY25", completeness: { completed: 5, total: 6 }, readiness: { cashSchedule: "missing" } });
    expect(data.statement).toMatchObject({ netIncome: "-23.00", capex: "340.00" });
    expect(data.scorecard.ratios.freeCashFlow).toBe(-115);
    expect(data.debtPosition).toMatchObject({ status: "required", unreconciledDebtDifference: "45.00" });
    expect(data.history.map(row => row.label)).toEqual(["FY24", "FY25"]);
    expect(await reconcileDebt(companyId, { baseline: (await repo.getIntake(companyId))!.baseline, governs: null, note: "One facility is missing from the ledger." })).toEqual(ok);
    expect((await current()).debtPosition).toMatchObject({ status: "explained", governingDebt: "1300.00" });

    // 02 SURVIVAL: 42 inputs come from verified records and none is typed.
    data = await current();
    const filled = prefillForecast(forecastRecords(data), data.closingCash, data.trade)!;
    expect(filled).toMatchObject({ complete: true, startingCash: "18.50" });
    expect(await confirmForecast(companyId, {
      baseline: (await repo.getIntake(companyId))!.baseline, receivablesDays: Number(filled.days.receivablesDays),
      inventoryDays: Number(filled.days.inventoryDays), payablesDays: Number(filled.days.payablesDays),
      weeks: filled.weeks.map(({ inflows, operatingOutflows, debtService }) => ({ inflows: inflows!, operatingOutflows: operatingOutflows!, debtService: debtService! })),
    })).toEqual(ok);
    data = await current();
    expect(data.completeness.completed).toBe(6);
    const service = data.schedule!.weeklyScheduleJson.reduce((sum, week) => sum + Number(week.debtService), 0);
    expect(service).toBeCloseTo(3 * 27, 2);

    // 03 CAPITAL and 04 DEBT LAB: an exit repays debt, and the same cash is then promised to a new project.
    const hub = data.projects.find(row => row.name === "Charging Hubs")!;
    expect(await updateProjectDecision(hub.id, "exit", hub.decision)).toEqual(ok);
    data = await current();
    const freed = data.portfolio.freedCashFromExits;
    expect(data.projects.find(row => row.id === hub.id)!.decision).toBe("exit");
    expect(freed).toBe(60);
    const assumptions = {
      rateReductionBps: 100, tenureExtensionMonths: 24, principalPaydownFromCash: freed, applyFreedCash: true, loanId: null,
      facilities: { [data.loans[1]!.id]: { ...noTerms, prepayment: "72.00" } },
    };
    const impact = simulateAvailableDebt(data.loans, data.covenants, data.statement, assumptions);
    expect(await saveDebtScenario(companyId, "Lender proposal", assumptions, JSON.parse(JSON.stringify(impact)))).toEqual(ok);
    data = await current();
    expect(await saveTurnaroundPlan(companyId, 0, {
      ...emptyTurnaround, scheduleStart: data.schedule!.weeklyScheduleJson[0]!.weekStart, horizon: 26, debtBasis: "restructured",
      scenarioId: data.scenarios[0]!.id, planWeek: data.schedule!.weeklyScheduleJson[0]!.weekStart,
    })).toEqual(ok);
    const depot = {
      id: "5d1f0c42-7a3e-4b18-9c60-000000000001", name: "Depot", initialCapex: "9.00", workingCapital: "0", terminalValue: "0",
      cashFlows: ["6", "6", "6"], rampUpYears: 0, discountRatePct: null, taxRatePct: 0, depreciationRatePct: 0, riskScore: 3, strategicImportance: 8,
    };
    expect(await saveCapitalPlan(companyId, 0, { ...emptyPlan, budget: "9", minimumCashReserve: "5", proposals: [depot] })).toEqual(ok);

    data = await current();
    const view = workspaceTurnaround(data);
    const pool = Object.fromEntries(view.allocation.entries.map(row => [row.key, Number(row.amount)]));
    // Opening 18.50 plus exit proceeds, less every claim, is the closing balance to the paisa.
    expect(Object.values(pool).reduce((sum, value) => sum + value, 0)).toBeCloseTo(Number(view.allocation.closing), 2);
    // The 72.00 prepayment uses the 60.00 exit first, then 12.00 of company cash that the 9.00 project also needs.
    expect(pool).toMatchObject({ opening: 18.5, exits: 60, prepayments: -72 });
    expect(view.allocation).toMatchObject({ status: "overdrawn", closing: -2.5, shortfall: 7.5 });
    // A prepayment that the exit covers leaves company cash alone, so the project is funded.
    const covered = { ...assumptions, facilities: { [data.loans[1]!.id]: { ...noTerms, prepayment: "12.00" } } };
    expect(workspaceTurnaround(data, { terms: covered }).allocation).toMatchObject({ status: "clear", closing: 9.5, shortfall: 0 });

    // 05 DOSSIER: the file a board receives carries the same conflict, terms, history and sources.
    const dossier = createDossier(data)!;
    expect(dossier.scenario).toBe("Lender proposal");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await renderWorkbook(dossier) as never);
    expect(book.worksheets.map(sheet => sheet.name)).toEqual([
      "01_Executive_Summary", "02_26Wk_Survival", "03_Project_Portfolio", "04_Debt_Restructuring", "05_Historical_Trends", "06_Risks", "07_Action_Plan", "08_Sources",
    ]);
    const { text } = await extractText(Uint8Array.from(await renderPdf(dossier) as Uint8Array), { mergePages: true });
    for (const fact of ["annual-report.pdf", "loans.csv", "One facility is missing from the ledger.", "Lender proposal", "FY24", "Depot", "Cash allocation conflict"]) {
      expect(text.replace(/\s+/g, " "), fact).toContain(fact);
    }
    expect(text).toMatch(/Shortfall\s+CONFLICT\s+₹?7\.50/);
    expect(text).not.toMatch(/NaN|Infinity/);
  });
});

describe("one cash pool for Capital and Debt Lab", () => {
  const data = open(records());
  const loan = data.loans[0]!.id;
  const terms = (prepayment: string, feePct = 0) => ({
    rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0, facilities: { [loan]: { ...noTerms, prepayment, feePct } },
  });
  const proposal = {
    id: "5d1f0c42-7a3e-4b18-9c60-000000000002", name: "Depot", initialCapex: "9.00", workingCapital: "0", terminalValue: "0", cashFlows: ["6", "6", "6"],
    rampUpYears: 0, discountRatePct: null, taxRatePct: 0, depreciationRatePct: 0, riskScore: 3, strategicImportance: 5,
  };
  const pool = (prepayment: string, reserve: string, budget: string | null = "10") => workspaceTurnaround(data, {
    capital: { ...emptyPlan, budget, minimumCashReserve: reserve, proposals: [proposal] }, terms: terms(prepayment),
  }).allocation;

  // Opening cash is 18.50 and the proposal needs 9.00. The remaining figures are worked out by hand.
  it.each([
    ["both plans fit", "4.00", "4", { status: "clear", closing: 5.5, shortfall: 0 }],
    ["the reserve is met exactly", "4.00", "5.5", { status: "clear", closing: 5.5, shortfall: 0 }],
    ["one lakh short of the reserve", "4.01", "5.5", { status: "below_reserve", closing: 5.49, shortfall: 0.01 }],
    ["the same cash is spent twice", "12.00", "4", { status: "overdrawn", closing: -2.5, shortfall: 6.5 }],
  ] as const)("%s", (_, prepayment, reserve, expected) => {
    expect(pool(prepayment, reserve)).toMatchObject(expected);
  });
});
