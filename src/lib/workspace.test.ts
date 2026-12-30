import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { updateProjectDecision } from "@/app/actions/capital";
import { switchCompany } from "@/app/actions/company";
import { saveDebtScenario } from "@/app/actions/debt";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository, repository } from "@/db/repository";
import type { DatabaseRows } from "@/db/schema";
import { simulateDebt } from "@/engine/debt";
import { gensolDemo } from "@/fixtures/gensol";
import { createDossier } from "@/reports/dossier";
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
  const impact = simulateDebt(data.loans, data.covenants, data.statement, assumptions);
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
  expect(workspace.survival.weeklyScheduleJson).toHaveLength(13);
  expect(await getActiveCompanyData(companyId)).toEqual(workspace);
  expect(await getActiveCompanyData("gensol-demo")).toEqual(workspace);
  expect(await getActiveCompanyData("unknown")).toBeNull();
});

it("never substitutes stale, unverified, missing or mismatched figures", async () => {
  const changes: ((db: DatabaseRows) => void)[] = [
    (db) => { db.financialStatements[0]!.isVerified = false; },
    (db) => { db.loans[0]!.isVerified = false; },
    (db) => { db.financialStatements[1]!.periodLabel = "FY24"; },
    (db) => { db.financialStatements[1]!.lineItemsJson!.unit = "USD"; },
    (db) => { db.financialStatements[2]!.lineItemsJson!.scope = "standalone"; },
    (db) => { db.financialStatements[0]!.totalEquity = null; },
    (db) => { db.survivalProfiles = []; },
  ];
  for (const change of changes) {
    const fixture = structuredClone(gensolDemo);
    change(fixture);
    await repository.replaceDemo(fixture);
    expect(await getActiveCompanyData()).toBeNull();
  }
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
