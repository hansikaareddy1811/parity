import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { gensolDemo } from "./gensol-demo";
import { createLocalRepository } from "./repository";
import { createLocalStore } from "./local-store";
import { extractDocument } from "@/ai/extract";
import { prepareProfile, prepareWorkspace } from "@/lib/workspace";
import { readLimits, type CovenantLimits } from "@/lib/covenants";
import { rowKeys, type DraftRecord } from "@/lib/drafts";
import type { ForecastInput, ReviewInput } from "./review";

const id = gensolDemo.companies[0]!.id;
const csv = "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nNorth Bank,24,7.5,1,2028-06-01,no,";
const file = { fileName: "terms.csv", format: "csv" as const, bytes: new TextEncoder().encode(csv) };
const check = (profile: Parameters<typeof prepareWorkspace>[0]) => !!prepareWorkspace(profile);

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "helios-review-"));
  onTestFinished(() => rm(dir, { force: true, recursive: true }));
  const store = createLocalStore(join(dir, "db.json"));
  const repo = createLocalRepository(store);
  await repo.replaceDemo(gensolDemo);
  const current = async () => {
    const intake = (await repo.getIntake(id))!;
    const doc = intake.queue[0]!;
    const input: ReviewInput = {
      documentId: doc.id, revision: doc.revision, baseline: intake.baseline, edits: [], confirm: true,
    };
    return { intake, input, row: doc.rows[0]! };
  };
  return { repo, store, current };
}

it("stages local ledgers, audits corrections, preserves reported debt and cites the reviewed field", async () => {
  const { repo, store, current } = await setup();
  const extraction = await extractDocument(file.bytes, file.format);
  await repo.importDocument(id, file, { extraction });
  const { input, row } = await current();
  expect((await store.read()).loans.at(-1)?.isVerified).toBe(false);
  expect((await repo.getVerifiedProfile(id))?.loans).toHaveLength(4);
  await expect(repo.review(randomUUID(), input, check)).rejects.toThrow();
  await expect(repo.review(id, { ...input, edits: [{ rowId: row.id, field: "isVerified", value: "true" }] }, check)).rejects.toThrow();
  await repo.review(id, { ...input, confirm: false, edits: [{ rowId: row.id, field: "principalOutstanding", value: "20" }] }, check);
  await expect(repo.review(id, input, check)).rejects.toThrow("changed");
  const next = (await current()).input;
  await repo.review(id, next, check);
  await expect(repo.review(id, next, check)).rejects.toThrow();
  await expect(repo.importDocument(id, file, { extraction })).rejects.toThrow("already");
  const snapshot = (await repo.getWorkspace(id))!;
  expect(snapshot.profile.loans).toHaveLength(5);
  expect(prepareWorkspace(snapshot.profile)?.statement.totalDebt).toBe("1300.00");
  expect(prepareProfile(snapshot.profile).debtPosition).toMatchObject({
    status: "required", balanceSheetDebt: "1300.00", loanLedgerDebt: "1320.00", unreconciledDebtDifference: "-20.00", governingDebt: "1300.00",
  });
  expect((await store.read()).auditLogs.some(log => log.fieldName === "totalDebt")).toBe(false);
  expect(snapshot.sources[row.id]?.principalOutstanding).toMatchObject({ corrected: true, fileName: file.fileName });
  expect((await store.read()).auditLogs).toContainEqual(expect.objectContaining({
    fieldName: "principalOutstanding", actor: "user_edit", oldValue: "24", newValue: "20",
  }));
  expect((await repo.getIntake(id))?.queue).toHaveLength(0);
});

it("keeps missing project amounts empty and allows a corrected zero only after confirmation", async () => {
  const { repo, store, current } = await setup();
  const data = gensolDemo.projects[0]!;
  const record: DraftRecord = { kind: "project", fields: Object.fromEntries(rowKeys("project").map(key => [key, {
    value: key === "liquidationValue" ? null : String(Reflect.get(data, key)), confidence: "low",
    location: "Projects B2", sourceExcerpt: "",
  }])) };
  await repo.importDocument(id, file, { extraction: { records: [record], evidence: [], raw: {} } });
  const { input, row } = await current();
  await expect(repo.review(id, input, check)).rejects.toThrow("Liquidation");
  const edits = [{ rowId: row.id, field: "liquidationValue", value: "0" }];
  await repo.review(id, { ...input, edits, confirm: false }, check);
  expect((await store.read()).projects.at(-1)?.isVerified).toBe(false);
  expect((await repo.getVerifiedProfile(id))?.projects).toHaveLength(5);
  await expect(repo.updateProjectDecision(id, row.id, "review", "exit")).rejects.toThrow();
  await repo.review(id, (await current()).input, check);
  expect((await repo.getVerifiedProfile(id))?.projects[0]).toMatchObject({ liquidationValue: "0", decision: "continue" });
  expect((await store.read()).projects).toHaveLength(5);
});

it("isolates mapping failures, retries evidence locally and rejects a stale company baseline", async () => {
  const { repo, current } = await setup();
  const doc = await repo.importDocument(id, file, { error: "Mapping failed", evidence: { pages: ["A"] } });
  await expect(repo.getMappingEvidence(randomUUID(), doc, 1)).rejects.toThrow();
  expect(await repo.getMappingEvidence(id, doc, 1)).toEqual({ pages: ["A"] });
  await repo.retryMapping(id, doc, 1, { extraction: await extractDocument(file.bytes, file.format) });
  const { input } = await current();
  await repo.editProfile(id, input.baseline, { name: "Demo", industry: "Solar", fiscalYearEnd: "03-31", painPoints: [] });
  await expect(repo.review(id, input, check)).rejects.toThrow("profile changed");
  expect((await repo.getVerifiedProfile(id))?.loans).toHaveLength(4);
});

it("promotes a reviewed statement atomically, preserves evidence and updates starting cash", async () => {
  const { repo, current } = await setup();
  const balance = gensolDemo.financialStatements[0]!;
  const original = { ...balance, ...balance.lineItemsJson };
  const record: DraftRecord = { kind: "balance_sheet", fields: Object.fromEntries(rowKeys("balance_sheet").map(key => [key, {
    value: String(Reflect.get(original, key)), confidence: "high", location: "p1 line 3", sourceExcerpt: key,
  }])) };
  await repo.importDocument(id, file, { extraction: { records: [record], evidence: [], raw: {} } });
  const { input, row } = await current();
  const edit = (field: string, value: string) => ({ rowId: row.id, field, value });
  await expect(repo.review(id, { ...input, edits: [edit("totalDebt", "-10")] }, check)).rejects.toThrow("Total Debt");
  expect((await repo.getVerifiedProfile(id))?.financialStatements).toEqual(gensolDemo.financialStatements);
  await repo.review(id, { ...input, edits: [edit("cashAndEquivalents", "21.95"), edit("totalDebt", "1290")] }, check);
  const snapshot = (await repo.getWorkspace(id))!;
  expect(prepareProfile(snapshot.profile).debtPosition.unreconciledDebtDifference).toBe("-10.00");
  expect(snapshot.profile.survivalProfile?.startingCash).toBe("21.95");
  expect(snapshot.sources[balance.id]?.cashAndEquivalents?.corrected).toBe(true);
  expect(snapshot.profile.financialStatements).toHaveLength(3);
});

const open = (profile: Parameters<typeof prepareProfile>[0]) => Boolean(prepareProfile(profile));
const nextYear: Record<string, string> = { periodLabel: "FY26", periodStart: "2025-04-01", periodEnd: "2026-03-31", cashAndEquivalents: "31.40" };

function statementRecords(changes: Record<string, string>): DraftRecord[] {
  return gensolDemo.financialStatements.map(row => {
    const values = { ...row, ...row.lineItemsJson, ...changes };
    return { kind: row.statementType, fields: Object.fromEntries(rowKeys(row.statementType).map(key => [key, {
      value: String(Reflect.get(values, key)), confidence: "high", location: "p1 line 1", sourceExcerpt: key,
    }])) };
  });
}

function forecast(baseline: string): ForecastInput {
  return {
    baseline, receivablesDays: 60, inventoryDays: 40, payablesDays: 50,
    weeks: Array.from({ length: 13 }, () => ({ inflows: "20.00", operatingOutflows: "12.00", debtService: "5.00" })),
  };
}

it("confirms a newer period with an outdated schedule, marks it for renewal and renews it in place", async () => {
  const { repo, store, current } = await setup();
  const before = gensolDemo.survivalProfiles[0]!;
  await expect(repo.confirmForecast(id, forecast((await repo.getIntake(id))!.baseline), open)).rejects.toThrow("already covers");
  await repo.importDocument(id, file, { extraction: { records: statementRecords(nextYear), evidence: [], raw: {} } });
  await repo.review(id, (await current()).input, open);

  const stale = prepareProfile((await repo.getVerifiedProfile(id))!);
  expect(stale).toMatchObject({ periodLabel: "FY26", periodEnd: "2026-03-31", survival: null, readiness: { cashSchedule: "renewal" } });
  expect(stale.completeness).toEqual({ completed: 5, total: 6, pct: 83 });
  expect(stale.scorecard.distressGrade).not.toBeNull();
  expect(stale.issues).toContainEqual(expect.objectContaining({ item: "cashSchedule", title: "Cash schedule needs renewal" }));
  // The old schedule keeps its own opening cash and dates.
  expect(stale.schedule).toEqual(before);
  expect((await store.read()).auditLogs).toContainEqual(expect.objectContaining({
    tableName: "survivalProfiles", fieldName: "status", oldValue: "current", newValue: "needs_renewal",
  }));

  const ready = (profile: Parameters<typeof prepareProfile>[0]) => prepareProfile(profile).readiness.cashSchedule === "verified";
  await repo.confirmForecast(id, forecast((await repo.getIntake(id))!.baseline), ready);
  const snapshot = (await repo.getWorkspace(id))!;
  const renewed = prepareProfile(snapshot.profile);
  expect(renewed.readiness.cashSchedule).toBe("verified");
  expect(renewed.survival).toMatchObject({ id: before.id, startingCash: "31.40", weeklyScheduleJson: expect.arrayContaining([
    expect.objectContaining({ week: 1, weekStart: "2026-04-01" }), expect.objectContaining({ week: 13, weekStart: "2026-06-24" }),
  ]) });
  expect((await store.read()).survivalProfiles).toHaveLength(1);
  expect(snapshot.sources[before.id]?.startingCash?.fileName).toBe(file.fileName);
  expect((await store.read()).auditLogs).toContainEqual(expect.objectContaining({ recordId: before.id, fieldName: "renewedSchedule", oldValue: before }));
});

it("logs an explanation, applies the chosen debt basis and drops it when a figure changes", async () => {
  const { repo, store, current } = await setup();
  const explain = async (governs: "balance_sheet" | "loan_ledger" | null, note = "") =>
    repo.reconcileDebt(id, { baseline: (await repo.getIntake(id))!.baseline, governs, note });
  const position = async () => prepareProfile((await repo.getVerifiedProfile(id))!);
  await expect(explain("loan_ledger")).rejects.toThrow("already agree");
  await repo.importDocument(id, file, { extraction: await extractDocument(file.bytes, file.format) });
  await repo.review(id, (await current()).input, open);
  expect((await position()).debtPosition).toMatchObject({ status: "required", unreconciledDebtDifference: "-24.00" });
  await expect(explain(null, "  ")).rejects.toThrow();
  await expect(repo.reconcileDebt(id, { baseline: "0".repeat(64), governs: "loan_ledger", note: "" })).rejects.toThrow("changed");

  await explain(null, "New facility drawn after the close");
  expect((await position()).debtPosition).toMatchObject({
    status: "explained", governs: "balance_sheet", explanation: { note: "New facility drawn after the close" },
  });
  await explain("loan_ledger", "Ledger includes the new facility");
  const governed = await position();
  expect(governed.debtPosition).toMatchObject({ status: "explained", governs: "loan_ledger", governingDebt: "1324.00", balanceSheetDebt: "1300.00" });
  expect(governed.statement.totalDebt).toBe("1324.00");
  expect(governed.scorecard.ratios.debtToEquity).toBe(3.31);
  const data = await store.read();
  expect(data.financialStatements.find(row => row.statementType === "balance_sheet")?.totalDebt).toBe("1300.00");
  expect(data.auditLogs.filter(log => log.fieldName === "debtReconciliation")).toMatchObject([
    { oldValue: null, newValue: { difference: "-24.00", governs: "balance_sheet" }, actor: "user_edit" },
    { oldValue: { governs: "balance_sheet" }, newValue: { governs: "loan_ledger", balanceSheetDebt: "1300.00", loanLedgerDebt: "1324.00" } },
  ]);

  const next = { ...file, bytes: new TextEncoder().encode(csv.replace("North Bank,24", "South Bank,6")) };
  await repo.importDocument(id, next, { extraction: await extractDocument(next.bytes, next.format) });
  await repo.review(id, (await current()).input, open);
  expect((await position()).debtPosition).toMatchObject({ status: "required", governs: "balance_sheet", unreconciledDebtDifference: "-30.00" });
});

it("stores printed opening and closing cash and questions a mismatch without blocking", async () => {
  const { repo, current } = await setup();
  const cash = statementRecords({ closingCash: "19.75" })[2]!;
  cash.fields.openingCash = { ...cash.fields.openingCash!, value: null };
  await repo.importDocument(id, file, { extraction: { records: [cash], evidence: [], raw: {} } });
  await repo.review(id, (await current()).input, open);
  const workspace = prepareProfile((await repo.getVerifiedProfile(id))!);
  const saved = workspace.statementIds.length;
  expect(saved).toBe(3);
  const row = (await repo.getVerifiedProfile(id))!.financialStatements.find(item => item.statementType === "cash_flow")!;
  expect(row.lineItemsJson).toMatchObject({ closingCash: "19.75" });
  expect(row.lineItemsJson).not.toHaveProperty("openingCash");
  expect(workspace.issues).toContainEqual(expect.objectContaining({ kind: "cash", detail: "Cash flow statement closes at 19.75 Cr. Balance sheet shows 18.50 Cr." }));
});

it("refuses a facility with principal outstanding at the close and accepts one repaid in full", async () => {
  const { repo, current } = await setup();
  const ledger = (principal: string, lender: string) => ({ ...file, bytes: new TextEncoder().encode(
    csv.replace("North Bank,24,7.5,1,2028-06-01", lender + "," + principal + ",7.5,0,2025-03-31")) });
  for (const [principal, lender] of [["24", "Old Bank"], ["0", "Repaid Bank"]] as const) {
    const upload = ledger(principal, lender);
    await repo.importDocument(id, upload, { extraction: await extractDocument(upload.bytes, upload.format) });
    const review = repo.review(id, (await current()).input, open);
    if (principal === "0") await review;
    else await expect(review).rejects.toThrow("Check Maturity Date");
  }
  expect((await repo.getVerifiedProfile(id))?.loans.map(row => row.lenderName)).toContain("Repaid Bank");
});

it("adds an earlier year beside the active one without changing it", async () => {
  const { repo, store, current } = await setup();
  const before = prepareProfile((await repo.getVerifiedProfile(id))!);
  const earlier = { periodLabel: "FY24", periodStart: "2023-04-01", periodEnd: "2024-03-31", cashAndEquivalents: "27.50", revenue: "1350.00", netIncome: "26.00" };
  await repo.importDocument(id, file, { extraction: { records: statementRecords(earlier), evidence: [], raw: {} } });
  await repo.review(id, (await current()).input, open);

  const snapshot = (await repo.getWorkspace(id))!;
  const after = prepareProfile(snapshot.profile);
  expect(snapshot.profile.financialStatements).toHaveLength(6);
  expect(after).toMatchObject({ periodLabel: "FY25", statement: before.statement, scorecard: before.scorecard, issues: before.issues, schedule: before.schedule });
  expect(after.history.map(period => [period.label, period.statement.revenue])).toEqual([["FY24", "1350.00"], ["FY25", "1460.00"]]);
  expect(after.history[0]!.repaymentBasis).toBe("current");
  // The earlier figure keeps the citation of the document it came from.
  expect(snapshot.sources[after.history[0]!.records.income_statement!]?.revenue?.fileName).toBe(file.fileName);

  // Correcting that year replaces it in place. A newer close then becomes active and both earlier years remain.
  const again = { ...file, bytes: new TextEncoder().encode("corrected") };
  await repo.importDocument(id, again, { extraction: { records: statementRecords({ ...earlier, revenue: "1355.00" }), evidence: [], raw: {} } });
  await repo.review(id, (await current()).input, open);
  const newer = { ...file, bytes: new TextEncoder().encode("newer") };
  await repo.importDocument(id, newer, { extraction: { records: statementRecords(nextYear), evidence: [], raw: {} } });
  await repo.review(id, (await current()).input, open);
  const latest = prepareProfile((await repo.getVerifiedProfile(id))!);
  expect(latest.periodLabel).toBe("FY26");
  expect(latest.history.map(period => [period.label, period.statement.revenue])).toEqual([["FY24", "1355.00"], ["FY25", "1460.00"], ["FY26", "1460.00"]]);
  expect((await store.read()).financialStatements).toHaveLength(9);
});

const covenantHeader = csv.split("\n")[0] + ",minDscr,maxDebtToEquity,minCurrentRatio,minInterestCoverage\n";
const limited = (values: string, lender = "North Bank") => ({
  ...file, bytes: new TextEncoder().encode(covenantHeader + lender + ",24,7.5,1,2028-06-01,no,," + values),
});
const none: CovenantLimits = { DSCR: null, DEBT_TO_EQUITY: null, CURRENT_RATIO: null, INTEREST_COVERAGE: null };

it("adds covenants from ledger columns once their facility is confirmed, with a source for each limit", async () => {
  const { repo, store, current } = await setup();
  const upload = limited("1.25x,3,,");
  await repo.importDocument(id, upload, { extraction: await extractDocument(upload.bytes, "csv") });
  expect((await store.read()).covenants).toHaveLength(gensolDemo.covenants.length);
  const { input, row } = await current();
  await repo.review(id, input, check);
  const snapshot = (await repo.getWorkspace(id))!;
  const added = snapshot.profile.covenants.filter(term => term.loanId === row.id);
  expect(added).toMatchObject([
    { metric: "DSCR", operator: "GTE", thresholdValue: "1.2500" }, { metric: "DEBT_TO_EQUITY", operator: "LTE", thresholdValue: "3.0000" },
  ]);
  expect(snapshot.sources[added[0]!.id]?.thresholdValue).toMatchObject({ fileName: file.fileName, location: "CSV row 2, minDscr" });
  // The loan row itself holds no covenant fields, and a blank column cites nothing.
  expect(Object.keys((await store.read()).loans.at(-1)!)).not.toContain("minDscr");
  expect(snapshot.sources[row.id]).not.toHaveProperty("minCurrentRatio");
  expect((await store.read()).auditLogs).toContainEqual(expect.objectContaining({ tableName: "covenants", recordId: added[0]!.id, fieldName: "covenant" }));
});

it("asks for a correction when covenant text is not a usable limit", async () => {
  const { repo, store, current } = await setup();
  const upload = limited("1.25 or better,,,");
  await repo.importDocument(id, upload, { extraction: await extractDocument(upload.bytes, "csv") });
  const { input, row } = await current();
  await expect(repo.review(id, input, check)).rejects.toThrow("Minimum DSCR");
  await expect(repo.review(id, { ...input, edits: [{ rowId: row.id, field: "minDscr", value: "0" }] }, check)).rejects.toThrow("Minimum DSCR");
  await repo.review(id, { ...input, edits: [{ rowId: row.id, field: "minDscr", value: "1.3" }] }, check);
  expect(readLimits((await store.read()).covenants, row.id)).toEqual({ ...none, DSCR: "1.3000" });
});

it("keeps existing covenants through a re-import with blank or changed columns", async () => {
  const { repo, store, current } = await setup();
  const loan = gensolDemo.loans[0]!;
  const before = readLimits(gensolDemo.covenants, loan.id);
  const reload = async (values: string) => {
    const bytes = new TextEncoder().encode(covenantHeader + `${loan.lenderName},600,14,16,${loan.maturityDate},yes,,` + values);
    await repo.importDocument(id, { ...file, bytes }, { extraction: await extractDocument(bytes, "csv") });
    await repo.review(id, (await current()).input, check);
    return readLimits((await store.read()).covenants, loan.id);
  };
  expect(await reload(",,,")).toEqual(before);
  expect(await reload(",,,4.5")).toEqual({ ...before, INTEREST_COVERAGE: "4.5000" });
});

it("adds, changes and removes a facility's covenants with an audit trail and a stale-page guard", async () => {
  const { repo, store } = await setup();
  await store.update(db => { db.covenants = []; });
  const loan = gensolDemo.loans[0]!.id;
  const read = async () => readLimits((await store.read()).covenants, loan);
  await repo.saveCovenants(id, loan, none, { ...none, DSCR: "1.25", CURRENT_RATIO: "1.1" });
  const saved = await read();
  expect(saved).toEqual({ ...none, DSCR: "1.2500", CURRENT_RATIO: "1.1000" });
  await expect(repo.saveCovenants(id, loan, none, { ...none, DSCR: "2" })).rejects.toThrow("changed");
  await expect(repo.saveCovenants(randomUUID(), loan, saved, none)).rejects.toThrow("not in the verified ledger");
  await expect(repo.saveCovenants(id, randomUUID(), none, saved)).rejects.toThrow("not in the verified ledger");
  await repo.saveCovenants(id, loan, saved, { ...saved, DSCR: "1.5", CURRENT_RATIO: null });
  expect(await read()).toEqual({ ...none, DSCR: "1.5000" });
  const { auditLogs, covenants } = await store.read();
  expect(covenants).toHaveLength(1);
  expect(auditLogs.map(log => [log.tableName, log.fieldName, log.actor])).toEqual([
    ["covenants", "covenant", "user_edit"], ["covenants", "covenant", "user_edit"],
    ["covenants", "thresholdValue", "user_edit"], ["covenants", "covenant", "user_edit"],
  ]);
  // Saving the same limits again changes nothing.
  await repo.saveCovenants(id, loan, await read(), await read());
  expect((await store.read()).auditLogs).toHaveLength(4);
});
