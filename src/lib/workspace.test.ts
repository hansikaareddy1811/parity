import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { saveCapitalPlan, updateProjectDecision } from "@/app/actions/capital";
import { switchCompany } from "@/app/actions/company";
import { saveCovenants, saveDebtScenario } from "@/app/actions/debt";
import { saveTurnaroundPlan } from "@/app/actions/survival";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository, repository } from "@/db/repository";
import type { DatabaseRows } from "@/db/schema";
import { simulateAvailableDebt } from "@/engine/partial";
import { gensolDemo } from "@/fixtures/gensol";
import { createDossier } from "@/reports/dossier";
import { readLimits } from "./covenants";
import { emptyPlan, emptyTurnaround, noStress, noTerms, type CapitalPlan, type TurnaroundPlan } from "./planning";
import { workspaceTurnaround } from "./turnaround";
import { activeCompanyCookie, getActiveCompanyData, type Workspace } from "./workspace";

const { cookieJar, revalidate } = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  revalidate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: revalidate }));
// These fixtures exercise post-authentication behavior with a disposable repository.
vi.mock("@/lib/session", () => ({
  getViewer: async () => ({ id: "fixture", email: "test@example.invalid" }),
  privateRepository: async () => repository,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (key: string) => ({ value: cookieJar.get(key) }),
    set: (key: string, value: string) => cookieJar.set(key, value),
  }),
}));

let store: ReturnType<typeof createLocalStore>;
const companyId = gensolDemo.companies[0]!.id;
const projectId = gensolDemo.projects[3]!.id;

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), "helios-workspace-"));
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });
  store = createLocalStore(join(dir, "db.json"));
  const local = createLocalRepository(store);
  await local.replaceDemo(gensolDemo);
  vi.spyOn(repository, "replaceDemo").mockImplementation(local.replaceDemo);
  vi.spyOn(repository, "getVerifiedProfile").mockImplementation(local.getVerifiedProfile);
  vi.spyOn(repository, "getWorkspace").mockImplementation(local.getWorkspace);
  vi.spyOn(repository, "updateProjectDecision").mockImplementation(local.updateProjectDecision);
  vi.spyOn(repository, "saveScenario").mockImplementation(local.saveScenario);
  vi.spyOn(repository, "saveCovenants").mockImplementation(local.saveCovenants);
  vi.spyOn(repository, "savePlan").mockImplementation(local.savePlan);
  vi.spyOn(repository, "saveTurnaround").mockImplementation(local.saveTurnaround);
  cookieJar.clear();
  revalidate.mockClear();
});

async function active() {
  const workspace = await getActiveCompanyData();
  if (!workspace) throw new Error("Expected a verified workspace");
  return workspace;
}

function scenario(data: Workspace) {
  const assumptions = {
    rateReductionBps: 125, tenureExtensionMonths: 12,
    principalPaydownFromCash: data.portfolio.freedCashFromExits,
    applyFreedCash: true,
  };
  const impact = simulateAvailableDebt(data.loans, data.covenants, data.statement, assumptions);
  return { assumptions, impact };
}

it("joins verified records by company, scope and annual period in one read", async () => {
  const workspace = await active();
  expect(repository.getWorkspace).toHaveBeenCalledTimes(1);
  expect(workspace.company.slug).toBe("gensol-demo");
  expect(workspace.periodLabel).toBe("FY25");
  expect(workspace.financialStatements).toEqual(gensolDemo.financialStatements.filter((row) => row.isVerified));
  expect(workspace.loans.map((loan) => loan.remainingMonths)).toEqual([84, 60, 48, 36]);
  expect(workspace.scorecard.distressGrade).toBe("F");
  expect(workspace.flags).toHaveLength(4);
  expect(workspace.survival?.weeklyScheduleJson).toHaveLength(13);
  expect(await getActiveCompanyData(companyId)).toEqual(workspace);
  expect(await getActiveCompanyData("gensol-demo")).toEqual(workspace);
  expect(await getActiveCompanyData("unknown")).toBeNull();
});

it("locks only the affected record for stale, unverified, missing or mismatched figures", async () => {
  type Item = keyof Workspace["readiness"];
  const changes: [Item, (db: DatabaseRows) => void][] = [
    ["balanceSheet", (db) => { db.financialStatements[0]!.isVerified = false; }],
    ["incomeStatement", (db) => { db.financialStatements[1]!.periodLabel = "FY24"; }],
    ["incomeStatement", (db) => { db.financialStatements[1]!.lineItemsJson!.unit = "USD"; }],
    ["cashFlow", (db) => { db.financialStatements[2]!.lineItemsJson!.scope = "standalone"; }],
    ["balanceSheet", (db) => { db.financialStatements[0]!.totalEquity = null; }],
    ["cashSchedule", (db) => { db.survivalProfiles = []; }],
  ];
  for (const [item, change] of changes) {
    const fixture = structuredClone(gensolDemo);
    change(fixture);
    await repository.replaceDemo(fixture);
    const { readiness, scorecard, statement, survival, completeness } = await active();
    expect(Object.entries(readiness).filter(([, state]) => state !== "verified")).toEqual([[item, "missing"]]);
    expect(completeness).toEqual({ completed: 5, total: 6, pct: 83 });
    expect(scorecard.distressGrade).toBe(item === "cashSchedule" ? "F" : null);
    if (item === "balanceSheet") expect([statement.totalDebt, scorecard.ratios.currentRatio, scorecard.indicators.solvency]).toEqual([null, null, null]);
    if (item === "incomeStatement") expect([statement.revenue, scorecard.ratios.netMarginPct, scorecard.indicators.profitability]).toEqual([null, null, null]);
    if (item === "cashFlow") expect([statement.capex, scorecard.ratios.freeCashFlow, scorecard.indicators.cashFlow]).toEqual([null, null, null]);
    if (item === "cashSchedule") expect(survival).toBeNull();
  }
});

it("keeps an unverified loan out of the ledger and reports the gap", async () => {
  const fixture: DatabaseRows = structuredClone(gensolDemo);
  fixture.loans[0]!.isVerified = false;
  await repository.replaceDemo(fixture);
  const workspace = await active();
  expect(workspace.loans).toHaveLength(3);
  expect(workspace.statement.totalDebt).toBe("1300.00");
  expect(workspace.debtPosition).toMatchObject({ status: "required", balanceSheetDebt: "1300.00", governs: "balance_sheet" });
});

it("discloses a balance sheet total that an earlier version replaced with the ledger sum", async () => {
  await store.update(db => {
    db.uploadedDocuments.push({
      id: randomUUID(), companyId, fileName: "ledger.csv", docType: "csv", fileUrl: "local", createdAt: new Date().toISOString(), extractionStatus: "verified",
      rawExtractedJson: { sequence: 1, sources: { [db.financialStatements[0]!.id]: {
        totalDebt: { fileName: "Verified loan ledger", location: "Sum of all verified principal balances", corrected: true },
      } } },
    });
  });
  expect((await active()).issues).toContainEqual(expect.objectContaining({ item: "balanceSheet", title: "Balance sheet debt came from the loan ledger" }));
});

it("switches only to a known company with a complete profile", async () => {
  expect((await switchCompany("invalid")).ok).toBe(false);
  expect((await switchCompany(randomUUID())).ok).toBe(false);
  expect(cookieJar.size).toBe(0);
  expect((await switchCompany(companyId)).ok).toBe(true);
  expect(cookieJar.get(activeCompanyCookie)).toBe(companyId);
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
  expect((await active()).company.id).toBe(companyId);
});

async function useWritableCompany() {
  await store.update(db => { db.companies[0]!.isDemo = false; });
}

it("blocks demo decisions and debt saves before either reaches persistence", async () => {
  const { assumptions, impact } = scenario(await active());
  expect((await updateProjectDecision(projectId, "exit")).ok).toBe(false);
  expect((await saveDebtScenario(companyId, "Demo", assumptions, impact)).ok).toBe(false);
  expect(repository.updateProjectDecision).not.toHaveBeenCalled();
  expect(repository.saveScenario).not.toHaveBeenCalled();
});

it("records a changed decision once, invalidates dependent pages and refreshes exit proceeds", async () => {
  await useWritableCompany();
  expect(await updateProjectDecision(projectId, "exit")).toEqual({ ok: true });
  expect(await updateProjectDecision(projectId, "exit")).toEqual({ ok: true });
  const data = await store.read();
  expect(data.auditLogs).toMatchObject([{
    companyId, tableName: "projects", recordId: projectId, fieldName: "decision",
    oldValue: "review", newValue: "exit", actor: "user_edit",
  }]);
  expect((await active()).portfolio.freedCashFromExits).toBe(78);
  expect(revalidate).toHaveBeenCalledWith("/capital");
  expect(revalidate).toHaveBeenCalledWith("/debt");
  await expect(repository.updateProjectDecision(companyId, projectId, "review", "continue"))
    .rejects.toThrow("changed");
  expect((await store.read()).auditLogs).toHaveLength(1);
});

it("preserves the newer exit when the old panel submits a different decision", async () => {
  await useWritableCompany();
  expect(await updateProjectDecision(projectId, "exit", "review")).toEqual({ ok: true });
  expect((await updateProjectDecision(projectId, "continue", "review")).ok).toBe(false);
  const data = await store.read();
  expect(data.projects.find(project => project.id === projectId)?.decision).toBe("exit");
  expect(data.auditLogs).toHaveLength(1);
  expect(revalidate).toHaveBeenCalledWith("/dossier");
});

it("rejects invalid input and mutations scoped to other companies", async () => {
  await useWritableCompany();
  const other = randomUUID();
  const foreignProject = randomUUID();
  await store.update((db) => {
    db.companies.push({ ...db.companies[0]!, id: other, slug: "other" });
    db.projects.push({ ...db.projects[0]!, id: foreignProject, companyId: other });
  });
  expect((await updateProjectDecision(foreignProject, "exit")).ok).toBe(false);
  expect((await updateProjectDecision("bad-id", "exit")).ok).toBe(false);
  expect((await updateProjectDecision(projectId, "defer" as "exit")).ok).toBe(false);
  const { assumptions, impact } = scenario(await active());
  expect((await saveDebtScenario(other, "Foreign", assumptions, impact)).ok).toBe(false);
  expect(await store.read()).toMatchObject({ auditLogs: [], scenarios: [] });
  expect(revalidate).not.toHaveBeenCalled();
});

it("saves a validated, reproducible debt scenario with the selected exit IDs", async () => {
  await useWritableCompany();
  await updateProjectDecision(projectId, "exit");
  const { assumptions, impact } = scenario(await active());
  expect(await saveDebtScenario(companyId, "  Negotiation  ", assumptions, impact)).toEqual({ ok: true });
  expect((await store.read()).scenarios).toMatchObject([{
    name: "Negotiation", companyId, computedImpactJson: impact,
    assumptionsJson: { ...assumptions, exitProjectIds: [projectId], periodLabel: "FY25" },
  }]);
  expect((await active()).scenarios[0]?.assumptionsJson).toEqual(assumptions);
  expect(revalidate).toHaveBeenCalledWith("/debt");
});

it("saves terms for one facility and never widens them when that facility leaves the ledger", async () => {
  await useWritableCompany();
  const data = await active();
  const loan = data.loans[0]!;
  const assumptions = { rateReductionBps: 0, tenureExtensionMonths: 24, principalPaydownFromCash: 0, applyFreedCash: false, loanId: loan.id };
  const impact = simulateAvailableDebt(data.loans, data.covenants, data.statement, assumptions);
  expect(await saveDebtScenario(companyId, "One lender", assumptions, impact)).toEqual({ ok: true });
  expect((await saveDebtScenario(companyId, "Unknown", { ...assumptions, loanId: randomUUID() }, impact)).ok).toBe(false);
  const saved = await active();
  expect(saved.scenarios[0]?.assumptionsJson).toEqual(assumptions);
  expect(createDossier(saved)!.sections[3]!.note).toContain("apply to " + loan.lenderName + " only");
  const orphaned = createDossier({ ...saved, loans: saved.loans.slice(1), covenants: saved.covenants.filter(row => row.loanId !== loan.id) })!.sections[3]!;
  expect(orphaned.note).toContain("no longer in the loan ledger");
  expect(orphaned.summary[1]![1].value).toBe("0 mo");
});

it("rejects forged results and stale cash even if the preview was initially valid", async () => {
  await useWritableCompany();
  await updateProjectDecision(projectId, "exit");
  const { assumptions, impact } = scenario(await active());
  const save = (config: unknown, result: unknown) => saveDebtScenario(companyId, "Test", config, result);
  expect((await saveDebtScenario(companyId, " ", assumptions, impact)).ok).toBe(false);
  expect((await save({ ...assumptions, rateReductionBps: -10 }, impact)).ok).toBe(false);
  expect((await save({ ...assumptions, applyFreedCash: false }, impact)).ok).toBe(false);
  expect((await save(assumptions, { ...impact, appliedPaydown: 999 })).ok).toBe(false);
  await updateProjectDecision(projectId, "review");
  expect((await save(assumptions, impact)).ok).toBe(false);
  expect((await store.read()).scenarios).toHaveLength(0);
});

it("preserves exact project proceeds through scenario validation, storage and the dossier", async () => {
  const amount = "9007199254740992.01";
  const fixture: DatabaseRows = structuredClone(gensolDemo);
  fixture.projects[3]!.decision = "exit";
  fixture.projects[3]!.liquidationValue = amount;
  fixture.financialStatements[0]!.totalDebt = amount;
  fixture.loans[0]!.principalOutstanding = "9007199254740292.01"; // Other facilities total 700.
  await repository.replaceDemo(fixture);
  await useWritableCompany();
  const { assumptions, impact } = scenario(await active());
  expect(assumptions.principalPaydownFromCash).toBe(amount);
  expect(impact).toMatchObject({ appliedPaydown: amount, unappliedCash: 0, after: { totalDebt: 0 } });
  const lossy = { ...assumptions, principalPaydownFromCash: Number(amount) };
  expect((await saveDebtScenario(companyId, "Rounded", lossy, impact)).ok).toBe(false);
  expect((await saveDebtScenario(companyId, "Full payoff", assumptions, impact)).ok).toBe(true);
  expect((await store.read()).scenarios).toMatchObject([{ assumptionsJson: assumptions, computedImpactJson: impact }]);
  const saved = await active();
  expect(saved.scenarios[0]?.assumptionsJson).toEqual(assumptions);
  const report = createDossier(saved)!;
  expect(report.sections[2]!.summary[2]![1].value).toBe(amount);
  expect(report.sections[3]!.summary[2]![1].value).toBe(amount);
  expect(report.sections[3]!.tables[0]!.rows[0]![2]!.value).toBe(0);
});

it("saves each lender's own terms, reports their cost and drops them when a lender leaves the ledger", async () => {
  await useWritableCompany();
  const data = await active();
  const loan = data.loans[0]!;
  const facilities = { [loan.id]: { ...noTerms, moratoriumMonths: 6, tenureExtensionMonths: 24, balloonPct: 20, feePct: 1, prepayment: "5" } };
  const assumptions = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0, applyFreedCash: false, facilities };
  const impact = simulateAvailableDebt(data.loans, data.covenants, data.statement, assumptions);
  expect(await saveDebtScenario(companyId, "Moratorium", assumptions, impact)).toEqual({ ok: true });
  const save = (terms: unknown) => saveDebtScenario(companyId, "Test", { ...assumptions, facilities: terms }, impact);
  expect((await save({ [randomUUID()]: facilities[loan.id] })).ok).toBe(false);
  expect((await save({ [loan.id]: { ...noTerms, moratoriumMonths: 25 } })).ok).toBe(false);
  expect((await save({ [loan.id]: { ...noTerms, prepayment: "-1" } })).ok).toBe(false);
  const saved = await active();
  expect(saved.scenarios[0]?.assumptionsJson).toEqual(assumptions);
  const section = createDossier(saved)!.sections[3]!;
  expect(section.note).toContain("once relief ends after month 6");
  expect(section.note).toContain("Cr of company cash");
  const terms = section.tables.find(table => table.title === "Terms by lender")!;
  expect(terms.rows.map(row => row[1]!.value)).toEqual(["24-month extension, 6-month moratorium, 20% balloon, 5.00 Cr prepaid, 1.00% fee"]);
  const cost = section.tables[0]!.rows.slice(-2);
  expect(cost.map(row => row[0]!.value)).toEqual(["Total lifetime interest", "Restructuring and prepayment fees"]);
  expect(cost[1]![2]!.value).toBe(impact.fees);
  const orphaned = createDossier({ ...saved, loans: saved.loans.slice(1), covenants: saved.covenants.filter(row => row.loanId !== loan.id) })!.sections[3]!;
  expect(orphaned.note).toContain("no longer in the loan ledger");
  expect(orphaned.tables.some(table => table.title === "Terms by lender")).toBe(false);
});

it("switches from not assessed to live breaches as soon as one covenant is saved", async () => {
  const [loan] = gensolDemo.loans;
  const none = { DSCR: null, DEBT_TO_EQUITY: null, CURRENT_RATIO: null, INTEREST_COVERAGE: null };
  expect((await saveCovenants(companyId, loan!.id, none, { ...none, DSCR: "1.25" })).ok).toBe(false);
  expect(repository.saveCovenants).not.toHaveBeenCalled();
  await useWritableCompany();
  await store.update(db => { db.covenants = []; });
  const breaches = async () => createDossier(await active())!.sections[3]!.tables[0]!.rows[3]![1]!.value;
  expect(await breaches()).toBe("Not assessed");
  expect((await saveCovenants(companyId, loan!.id, none, { ...none, DSCR: "0" })).ok).toBe(false);
  expect((await saveCovenants(companyId, loan!.id, none, { ...none, EBITDA: "2" })).ok).toBe(false);
  expect((await saveCovenants(randomUUID(), loan!.id, none, { ...none, DSCR: "1.25" })).ok).toBe(false);
  expect(revalidate).not.toHaveBeenCalled();
  expect(await saveCovenants(companyId, loan!.id, none, { ...none, DSCR: "1.25" })).toEqual({ ok: true });
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
  expect(await breaches()).toBe(1);
  const limits = readLimits((await active()).covenants, loan!.id);
  expect(await saveCovenants(companyId, loan!.id, none, none)).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
  expect(await saveCovenants(companyId, loan!.id, limits, none)).toEqual({ ok: true });
  expect(await breaches()).toBe("Not assessed");
});

it("keeps one allocation plan per company, apart from debt scenarios and verified projects", async () => {
  const plan: CapitalPlan = {
    ...emptyPlan, budget: "40.00", minimumCashReserve: "5", exits: { [projectId]: { costPct: 10, months: 6 } },
    proposals: [{
      id: randomUUID(), name: "Depot automation", initialCapex: "8.00", workingCapital: "0", terminalValue: "1", cashFlows: ["3", "4", "4"],
      rampUpYears: 0, discountRatePct: null, taxRatePct: 25, depreciationRatePct: 30, riskScore: 4, strategicImportance: 7,
    }],
  };
  expect((await saveCapitalPlan(companyId, 0, plan)).ok).toBe(false);
  await useWritableCompany();
  expect((await active()).capitalPlan).toEqual({ revision: 0, plan: emptyPlan });
  for (const wrong of [{ ...plan, budget: "-1" }, { ...plan, maxRiskScore: 11 }, { ...plan, proposals: [plan.proposals[0], plan.proposals[0]] },
    { ...plan, proposals: [{ ...plan.proposals[0], cashFlows: [] }] }, { ...plan, extra: true }]) {
    expect((await saveCapitalPlan(companyId, 0, wrong)).ok).toBe(false);
  }
  expect((await saveCapitalPlan(randomUUID(), 0, plan)).ok).toBe(false);
  expect(repository.savePlan).not.toHaveBeenCalled();
  const verified = await repository.getVerifiedProfile(companyId);
  expect(await saveCapitalPlan(companyId, 0, plan)).toEqual({ ok: true });
  expect(await saveCapitalPlan(companyId, 0, emptyPlan)).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
  expect(await saveCapitalPlan(companyId, 1, { ...plan, budget: "6" })).toEqual({ ok: true });
  const data = await active();
  expect(data.capitalPlan).toEqual({ revision: 2, plan: { ...plan, budget: "6" } });
  expect(data.scenarios).toEqual([]);
  const { scenarios, auditLogs } = await store.read();
  expect(scenarios).toHaveLength(1);
  // The stored result comes from the server's own calculation: the proposal no longer fits the smaller budget.
  expect(scenarios[0]).toMatchObject({ computedImpactJson: { allocation: { spendable: 6, capexDeployed: 0, decisions: [{ action: "defer", reasons: ["capital"] }] } } });
  expect(auditLogs.map(log => log.fieldName)).toEqual(["capitalPlan", "capitalPlan"]);
  expect(await repository.getVerifiedProfile(companyId)).toEqual(verified);
});

it("saves one turnaround plan without changing the confirmed schedule, and shares its outlook", async () => {
  const draft: TurnaroundPlan = { ...emptyTurnaround, scheduleStart: "2025-04-01", horizon: 26, edits: { "2025-04-15": { inflows: "31.00" } } };
  expect((await saveTurnaroundPlan(companyId, 0, draft)).ok).toBe(false);
  await useWritableCompany();
  const verified = await repository.getVerifiedProfile(companyId);
  for (const wrong of [{ ...draft, horizon: 12 }, { ...draft, edits: { "2025-04-15": { inflows: "-1" } } }, { ...draft, edits: { "2025-04-15": { debtService: "1" } } },
    { ...draft, scenarioId: "latest" }, { ...draft, extra: true }]) {
    expect(await saveTurnaroundPlan(companyId, 0, wrong)).toMatchObject({ ok: false, error: expect.stringContaining("weekly figure") });
  }
  expect((await saveTurnaroundPlan(randomUUID(), 0, draft)).ok).toBe(false);
  expect(repository.saveTurnaround).not.toHaveBeenCalled();
  // Figures typed against an earlier schedule, and a scenario that no longer exists, are refused.
  expect(await saveTurnaroundPlan(companyId, 0, { ...draft, scheduleStart: "2024-04-01" })).toMatchObject({ ok: false, error: expect.stringContaining("schedule changed") });
  expect(await saveTurnaroundPlan(companyId, 0, { ...draft, scenarioId: randomUUID() })).toMatchObject({ ok: false, error: expect.stringContaining("no longer saved") });

  expect(await saveTurnaroundPlan(companyId, 0, draft)).toEqual({ ok: true });
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
  expect(await saveTurnaroundPlan(companyId, 0, draft)).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
  const data = await active();
  expect(data.turnaround).toEqual({ revision: 1, plan: draft });
  expect(data.survival!.weeklyScheduleJson).toHaveLength(26);
  expect(data.survival!.weeklyScheduleJson[2]!.inflows).toBe("31.00");
  expect(data.schedule!.weeklyScheduleJson).toHaveLength(13);
  expect(data.scenarios).toEqual([]);
  const { scenarios, auditLogs } = await store.read();
  expect(scenarios).toHaveLength(1);
  expect(scenarios[0]!.computedImpactJson).toMatchObject({ horizon: 26, startingCash: 18.5 });
  expect(auditLogs.map(log => log.fieldName)).toEqual(["turnaroundPlan"]);
  expect(await repository.getVerifiedProfile(companyId)).toEqual(verified);
});

it("puts a selected debt scenario, exits and new projects into one cash pool", async () => {
  await useWritableCompany();
  const { loans } = await active();
  const facilities = { [loans[0]!.id]: { ...noTerms, prepayment: "12.00" } };
  const assumptions = { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: false, principalPaydownFromCash: 0, loanId: null, facilities };
  const impact = simulateAvailableDebt(loans, (await active()).covenants, (await active()).statement, assumptions);
  expect(await saveDebtScenario(companyId, "Early repayment", assumptions, impact)).toEqual({ ok: true });
  const [saved] = (await active()).scenarios;
  expect(workspaceTurnaround(await active()).hasPlan).toBe(false);

  const plan: TurnaroundPlan = { ...emptyTurnaround, scheduleStart: "2025-04-01", scenarioId: saved!.id, debtBasis: "restructured", planWeek: "2025-04-01", controls: noStress };
  expect(await saveTurnaroundPlan(companyId, 0, plan)).toEqual({ ok: true });
  const capital: CapitalPlan = { ...emptyPlan, budget: "10", minimumCashReserve: "4", proposals: [{
    id: randomUUID(), name: "Depot automation", initialCapex: "9.00", workingCapital: "0", terminalValue: "0", cashFlows: ["6", "6", "6"],
    rampUpYears: 0, discountRatePct: null, taxRatePct: 0, depreciationRatePct: 0, riskScore: 4, strategicImportance: 7,
  }] };
  expect(await saveCapitalPlan(companyId, 0, capital)).toEqual({ ok: true });
  const { allocation, claims } = workspaceTurnaround(await active());
  // 18.50 less 12.00 leaves 6.50. The 9.00 project is budgeted, so 6.50 − 9.00 = −2.50, which is 6.50 below the reserve.
  expect(allocation).toMatchObject({ status: "overdrawn", debtClaims: 12, capitalClaims: 9, closing: -2.5, shortfall: 6.5 });
  expect(claims.waitingProposals).toEqual(["Depot automation"]);
  const { scenarios } = await store.read();
  expect(scenarios.find(row => row.name !== "Early repayment" && JSON.stringify(row.assumptionsJson).includes("capital_plan"))!.computedImpactJson)
    .toMatchObject({ cashPool: { shortfall: 6.5 } });
  expect(createDossier(await active())!.scenarioId).toBe(saved!.id);
});
