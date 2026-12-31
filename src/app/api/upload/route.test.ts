import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { expect, it, onTestFinished, vi } from "vitest";
import { reviewDocument, updateCompanyProfile } from "@/app/actions/data";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository, repository } from "@/db/repository";
import { gensolDemo } from "@/fixtures/gensol";
import { POST } from "./route";

const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: generate }));
// These fixtures exercise post-authentication behavior with a disposable repository.
vi.mock("@/lib/session", () => ({
  getViewer: async () => ({ id: "fixture", email: "test@example.invalid" }),
  privateRepository: async () => repository,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const endpoint = "http://localhost/api/upload";
const companyId = gensolDemo.companies[0]!.id;
async function setup(isDemo = false) {
  const dir = await mkdtemp(join(tmpdir(), "helios-upload-"));
  onTestFinished(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    generate.mockReset();
    await rm(dir, { recursive: true, force: true });
  });
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AI_PROVIDER", "ollama");
  vi.stubEnv("AI_BASE_URL", "");
  const store = createLocalStore(join(dir, "db.json"));
  const repo = createLocalRepository(store);
  await repo.replaceDemo(gensolDemo);
  if (!isDemo) await store.update(db => { db.companies[0]!.isDemo = false; });
  vi.spyOn(repository, "getVerifiedProfile").mockImplementation(repo.getVerifiedProfile);
  vi.spyOn(repository, "importDocument").mockImplementation(repo.importDocument);
  vi.spyOn(repository, "getMappingEvidence").mockImplementation(repo.getMappingEvidence);
  vi.spyOn(repository, "retryMapping").mockImplementation(repo.retryMapping);
  vi.spyOn(repository, "review").mockImplementation(repo.review);
  return repo;
}

function upload(bytes: Uint8Array, id = companyId, provider = "ollama") {
  const body = new FormData();
  body.set("companyId", id);
  body.set("provider", provider);
  body.set("file", new File([Uint8Array.from(bytes)], "statement.pdf", { type: "application/pdf" }));
  return POST(new Request(endpoint, { method: "POST", body }));
}

it("requires a key before attempting custom PDF mapping in production without server AI", async () => {
  const repo = await setup();
  vi.stubEnv("NODE_ENV", "production");
  const response = await upload(new TextEncoder().encode("%PDF-1.7"));
  expect(response.status).toBe(428);
  expect(await response.json()).toMatchObject({ code: "BYOK_REQUIRED" });
  expect(generate).not.toHaveBeenCalled();
  expect((await repo.getIntake(companyId))?.history).toHaveLength(0);
});

it("refuses demo writes before mapping or staging the file", async () => {
  const repo = await setup(true);
  expect((await upload(new TextEncoder().encode("%PDF-demo"))).status).toBe(403);
  expect(generate).not.toHaveBeenCalled();
  expect(repository.importDocument).not.toHaveBeenCalled();
  expect((await repo.getIntake(companyId))?.queue).toEqual([]);
});

it("keeps demo uploads in preview and rejects direct profile and confirmation actions", async () => {
  const repo = await setup(true);
  const baseline = (await repo.getIntake(companyId))!;
  const form = new FormData();
  const csv = "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nPreview Bank,45,10.25,0.65,2029-04-30,yes,Equipment";
  form.set("file", new File([csv], "preview.csv"));
  const response = await POST(new Request(endpoint, {
    method: "POST", headers: { "X-Parity-Preview": "1" }, body: form,
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ records: [{ fields: { lenderName: { value: "Preview Bank" } } }] });
  const { industry, fiscalYearEnd, painPoints } = baseline.company;
  const edit = vi.spyOn(repository, "editProfile").mockImplementation(repo.editProfile);
  expect(await updateCompanyProfile(companyId, baseline.baseline, {
    name: "Changed", industry, fiscalYearEnd, painPoints,
  })).toEqual({ ok: false, error: "Demo profiles are read-only." });
  expect(await reviewDocument(companyId, {
    documentId: randomUUID(), baseline: baseline.baseline, revision: 1, confirm: true, edits: [],
  })).toEqual({ ok: false, error: "Demo profiles are read-only." });
  expect(edit).not.toHaveBeenCalled();
  expect(repository.review).not.toHaveBeenCalled();
  expect(repository.importDocument).not.toHaveBeenCalled();
  expect(await repo.getIntake(companyId)).toEqual(baseline);
});

it("rejects a wrong company, stale provider or fake PDF before sending text or writing drafts", async () => {
  const repo = await setup();
  const bytes = new TextEncoder().encode("plain text");
  expect((await upload(bytes, randomUUID())).status).toBe(409);
  expect((await upload(bytes, companyId, "groq")).status).toBe(409);
  expect((await upload(bytes)).status).toBe(415);
  expect(generate).not.toHaveBeenCalled();
  expect((await repo.getIntake(companyId))?.queue).toHaveLength(0);
});

it("retries a failed PDF mapping from retained local text, then verifies only a human-approved correction", async () => {
  const repo = await setup();
  const pdf = await renderToBuffer(createElement(Document, {},
    createElement(Page, {}, createElement(Text, {}, "Consolidated FY25 INR crore")),
    createElement(Page, {}, createElement(Text, {}, "Operating cash flow 220.00"))));
  generate.mockRejectedValueOnce(new Error("provider details must stay private"));
  const res = await upload(pdf);
  expect(res.status).toBe(422);
  expect(JSON.stringify(await res.json())).not.toContain("provider details");
  const doc = (await repo.getIntake(companyId))!.queue[0]!;
  expect(doc.canRetry).toBe(true);
  const source = (printed: string, page = 1) => ({ printed, page, line: 1, sourceExcerpt: printed, confidence: "high" });
  generate.mockResolvedValueOnce({ object: {
    is_verified: false, records: [{ kind: "cash_flow", fields: {
      periodLabel: source("FY25"), unit: source("INR crore"), scope: source("Consolidated"),
      periodStart: null, periodEnd: null, operatingCashFlow: source("220.00", 2), capex: null,
    } }],
  } });
  const retry = await POST(new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documentId: doc.id, revision: doc.revision, provider: "ollama", companyId }),
  }));
  expect(retry.status).toBe(200);
  expect(generate.mock.calls[0]![0].prompt).toBe(generate.mock.calls[1]![0].prompt);
  expect((await repo.getVerifiedProfile(companyId))?.financialStatements).toEqual(gensolDemo.financialStatements);
  const intake = (await repo.getIntake(companyId))!;
  const draft = intake.queue[0]!;
  expect(draft.rows[0]?.isVerified).toBe(false);
  const values = { periodStart: "2024-04-01", periodEnd: "2025-03-31", capex: "360", operatingCashFlow: "221" };
  const confirmed = await reviewDocument(companyId, {
    documentId: doc.id, revision: draft.revision, baseline: intake.baseline, confirm: true,
    edits: Object.entries(values).map(([field, value]) => ({ field, value, rowId: draft.rows[0]!.id })),
  });
  expect(confirmed.ok).toBe(true);
  const workspace = (await repo.getWorkspace(companyId))!;
  const cash = workspace.profile.financialStatements.find(row => row.statementType === "cash_flow")!;
  expect(cash.operatingCashFlow).toBe("221");
  expect(workspace.sources[cash.id]?.operatingCashFlow).toMatchObject({
    fileName: "statement.pdf", corrected: true, location: "PDF page 2, line 1",
  });
});
