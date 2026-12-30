import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { gensolDemo } from "./gensol-demo";
import { createLocalRepository } from "./repository";
import { createLocalStore } from "./local-store";
import { extractDocument } from "@/ai/extract";
import { prepareWorkspace } from "@/lib/workspace";
import { rowKeys, type DraftRecord } from "@/lib/drafts";
import type { ReviewInput } from "./review";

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

it("stages local ledgers, audits corrections, reconciles debt once and cites the reviewed field", async () => {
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
  expect(prepareWorkspace(snapshot.profile)?.statement.totalDebt).toBe("1320.00");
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
  await expect(repo.review(id, { ...input, edits: [edit("totalDebt", "10")] }, check)).rejects.toThrow("loan total");
  expect((await repo.getVerifiedProfile(id))?.financialStatements).toEqual(gensolDemo.financialStatements);
  await repo.review(id, { ...input, edits: [edit("cashAndEquivalents", "21.95")] }, check);
  const snapshot = (await repo.getWorkspace(id))!;
  expect(snapshot.profile.survivalProfile?.startingCash).toBe("21.95");
  expect(snapshot.sources[balance.id]?.cashAndEquivalents?.corrected).toBe(true);
  expect(snapshot.profile.financialStatements).toHaveLength(3);
});
