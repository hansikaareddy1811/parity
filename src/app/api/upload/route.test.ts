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

const lines = ["Consolidated Balance Sheet (₹ in lakhs)", "Particulars  FY25  FY24", "Inventories  1,250.00  1,100.00", "Total assets  9,000.00  8,000.00"];
const blankPage = () => renderToBuffer(createElement(Document, {}, createElement(Page, {}, createElement(Text, {}, ""))));
function submit(bytes: Uint8Array, values: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new FormData();
  for (const [key, value] of Object.entries({ companyId, provider: "ollama", ...values })) body.set(key, value);
  body.set("file", new File([Uint8Array.from(bytes)], "scan.pdf", { type: "application/pdf" }));
  return POST(new Request(endpoint, { method: "POST", body, headers }));
}

it("asks the browser to read weak pages before any text reaches a model, then maps the visual reading", async () => {
  const repo = await setup();
  const file = await blankPage();
  const first = await submit(file, { staged: "1" });
  expect(await first.json()).toEqual({ extractionStatus: "needs_reading", weakPages: [1], pageCount: 1 });
  const broken = await submit(new TextEncoder().encode("%PDF-1.7 truncated"), { staged: "1" });
  expect(await broken.json()).toEqual({ extractionStatus: "needs_reading", weakPages: null, pageCount: null });
  expect(generate).not.toHaveBeenCalled();
  expect((await repo.getIntake(companyId))!.queue).toHaveLength(0);
  expect((await submit(file, { reading: "{}" })).status).toBe(400);

  const cite = (printed: string, line: number) => ({ printed, sourceExcerpt: printed, page: 1, line, confidence: "high" });
  const record = (year: string, inventory: string, totalAssets: string) => ({ kind: "balance_sheet", fields: {
    unit: cite("₹ in lakhs", 1), scope: cite("Consolidated", 1), periodLabel: cite(year, 2), periodStart: null, periodEnd: null,
    cashAndEquivalents: null, currentAssets: null, currentLiabilities: null, inventory: cite(inventory, 3), accountsReceivable: null,
    accountsPayable: null, totalAssets: cite(totalAssets, 4), totalDebt: null, totalEquity: null,
  } });
  generate.mockResolvedValueOnce({ object: { is_verified: false, records: [record("FY25", "1,250.00", "9,000.00"), record("FY24", "1,100.00", "8,000.00")] } });
  const read = await submit(file, { reading: JSON.stringify({ pageCount: 1, pages: [{ page: 1, method: "ocr", text: lines.join("\n") }] }) });
  expect(read.status).toBe(200);
  const intake = (await repo.getIntake(companyId))!;
  const [doc] = intake.queue;
  expect(doc).toMatchObject({ isPdf: true, methods: ["ocr"], unreadablePages: [] });
  expect(doc!.rows.map(row => [row.fields.periodLabel!.value, row.excluded === true])).toEqual([["FY25", false], ["FY24", true]]);
  expect(await repo.getOriginal(companyId, doc!.id)).toMatchObject({ fileName: "scan.pdf", bytes: new Uint8Array(file) });
  expect(await repo.getOriginal(randomUUID(), doc!.id)).toBeNull();

  // Correct the unit, complete the current year and leave the prior year out.
  const [current, prior] = doc!.rows;
  const edits = Object.entries({
    periodStart: "2024-04-01", periodEnd: "2025-03-31", cashAndEquivalents: "10", currentAssets: "500", currentLiabilities: "400",
    totalDebt: "300", totalEquity: "200",
  }).map(([field, value]) => ({ rowId: current!.id, field, value }));
  const before = (await repo.getVerifiedProfile(companyId))!.financialStatements;
  const review = { documentId: doc!.id, revision: doc!.revision, baseline: intake.baseline, edits, confirm: true };
  expect(await reviewDocument(companyId, { ...review, excluded: [current!.id, prior!.id] })).toMatchObject({ ok: false, error: expect.stringMatching(/at least one record/) });
  expect(await reviewDocument(companyId, { ...review, units: [{ rowId: current!.id, unit: "Millions" }], excluded: [prior!.id] })).toEqual({ ok: true });
  const profile = (await repo.getVerifiedProfile(companyId))!;
  const balance = profile.financialStatements.find(row => row.statementType === "balance_sheet")!;
  expect(balance).toMatchObject({ inventory: "125.00", totalAssets: "900.00", periodLabel: "FY25" });
  expect(profile.financialStatements).toHaveLength(before.length);
  const { sources } = (await repo.getWorkspace(companyId))!;
  expect(sources[balance.id]).toMatchObject({ inventory: { corrected: false, location: "PDF page 1, line 3" }, totalDebt: { corrected: true } });
});

it("stages empty statements for manual entry with no key and refuses standalone figures until the scope is switched", async () => {
  const repo = await setup();
  vi.stubEnv("NODE_ENV", "production");
  expect((await submit(await blankPage(), { manual: "1" })).status).toBe(200);
  expect(generate).not.toHaveBeenCalled();
  const intake = (await repo.getIntake(companyId))!;
  const [doc] = intake.queue;
  const [, income] = doc!.rows;
  const excluded = doc!.rows.filter(row => row !== income).map(row => row.id);
  const values = { periodLabel: "FY25", periodStart: "2024-04-01", periodEnd: "2025-03-31", scope: "standalone",
    revenue: "90", costOfGoodsSold: "50", ebitda: "12", netIncome: "-3", interestExpense: "4" };
  const review = (scope: string) => reviewDocument(companyId, {
    documentId: doc!.id, revision: doc!.revision, baseline: intake.baseline, confirm: true, excluded,
    edits: Object.entries({ ...values, scope }).map(([field, value]) => ({ rowId: income!.id, field, value })),
  });
  expect(await review("standalone")).toEqual({ ok: false, error: expect.stringMatching(/Check Scope.*consolidated/) });
  expect(await review("consolidated")).toEqual({ ok: true });
});

it("lets a file that failed before be read again under the same record, with its figures entered by hand", async () => {
  const repo = await setup();
  const file = await blankPage();
  expect((await submit(file, {})).status).toBe(422);
  const [failed] = (await repo.getIntake(companyId))!.queue;
  expect(failed).toMatchObject({ canRetry: false, error: expect.stringMatching(/No readable text/) });
  generate.mockRejectedValueOnce(new Error("offline"));
  expect((await submit(file, { reading: JSON.stringify({ pageCount: 1, pages: [{ page: 1, method: "ocr", text: lines.join("\n") }] }) })).status).toBe(422);
  const [unmapped] = (await repo.getIntake(companyId))!.queue;
  expect(unmapped).toMatchObject({ id: failed!.id, canRetry: true, methods: ["ocr"] });
  const manual = await POST(new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", "content-length": "200" },
    body: JSON.stringify({ documentId: unmapped!.id, revision: unmapped!.revision, provider: "local", companyId, manual: true }),
  }));
  expect(manual.status).toBe(200);
  const { queue } = (await repo.getIntake(companyId))!;
  expect(queue).toHaveLength(1);
  expect(queue[0]!.rows.map(row => [row.kind, row.excluded])).toEqual([["balance_sheet", true], ["income_statement", true], ["cash_flow", true]]);
  expect((await submit(file, { manual: "1" })).status).toBe(409);
});
