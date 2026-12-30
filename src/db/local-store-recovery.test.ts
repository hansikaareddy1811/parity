import { createHash } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { gensolDemo } from "./gensol-demo";
import { createLocalStore } from "./local-store";
import { createLocalRepository } from "./repository";

// Keep the real filesystem, lock and repository. Inject only the failing syscall.
vi.mock("node:fs/promises", async (load) => {
  const actual = await load<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename), rm: vi.fn(actual.rm) };
});
const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
afterEach(() => { vi.resetAllMocks(); });

const company = gensolDemo.companies[0]!.id;
const file = { fileName: "plant.csv", format: "csv" as const, bytes: Buffer.from("name\r\nPlant\r\n") };
const digest = createHash("sha256").update(file.bytes).digest("hex");
const extraction = {
  raw: {}, evidence: [], records: [{ kind: "project" as const, fields: {
    name: { value: "Plant", location: "CSV row 2, name", sourceExcerpt: "Plant", confidence: "high" as const },
  } }],
};

async function setup() {
  const root = await fs.mkdtemp(join(tmpdir(), "helios-store-recovery-"));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const db = join(root, "db.json");
  const uploads = join(root, "uploads", company);
  const original = join(uploads, digest);
  const reopen = () => createLocalRepository(createLocalStore(db));
  await reopen().replaceDemo(gensolDemo);
  const upload = () => reopen().importDocument(company, file, { extraction });
  async function checkCommit(id: string) {
    const data = await createLocalStore(db).read();
    expect(data.uploadedDocuments).toMatchObject([{
      id, companyId: company, fileUrl: "local://uploads/" + company + "/" + digest,
      extractionStatus: "needs_review", rawExtractedJson: { digest },
    }]);
    expect((await reopen().getIntake(company))!.queue).toHaveLength(1);
    expect(await fs.readFile(original)).toEqual(file.bytes);
    expect(await fs.readdir(uploads)).toEqual([digest]);
    expect((await fs.readdir(root)).sort()).toEqual(["db.json", "uploads"]);
  }
  return { db, uploads, original, reopen, upload, checkCommit };
}

it("replaces a partial original left by an interrupted upload before committing a single draft", async () => {
  const { uploads, original, upload, checkCommit } = await setup();
  await fs.mkdir(uploads, { recursive: true });
  await fs.writeFile(original, file.bytes.subarray(0, 3));
  const id = await upload();
  await expect(upload()).rejects.toThrow("already in Data Hub");
  await checkCommit(id);
});

it.each([false, true])("rolls back a failed database rename without deleting a reused original (pre-existing %s)", async (existing) => {
  const { db, uploads, original, reopen, upload, checkCommit } = await setup();
  if (existing) {
    await fs.mkdir(uploads, { recursive: true });
    await fs.writeFile(original, file.bytes);
  }
  const before = await fs.readFile(db);
  const busy = new Error("Synthetic database rename failure");
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to !== db) return fs.rename(from, to);
    // The original is already public in this company's directory, but the
    // metadata must remain invisible until the final database rename.
    expect(await fs.readFile(original)).toEqual(file.bytes);
    expect(await fs.readFile(db)).toEqual(before);
    throw busy;
  });
  await expect(upload()).rejects.toBe(busy);
  vi.mocked(rename).mockReset();
  expect(await fs.readFile(db)).toEqual(before);
  expect((await reopen().getIntake(company))!.queue).toEqual([]);
  expect(await fs.readdir(uploads)).toEqual(existing ? [digest] : []);
  if (existing) expect(await fs.readFile(original)).toEqual(file.bytes);
  await checkCommit(await upload());
});

it("restores a damaged linked original on replay without changing reviewed records", async () => {
  const { db, upload, checkCommit, original } = await setup();
  const id = await upload();
  const snapshot = await fs.readFile(db);
  await fs.writeFile(original, file.bytes.subarray(0, 3));
  await expect(upload()).rejects.toThrow("original file was restored");
  await checkCommit(id);
  expect(await fs.readFile(db)).toEqual(snapshot);
});

it.each(["lock", "temp"])("allows a subsequent writer after a transient %s cleanup failure", async (kind) => {
  const { db, reopen, upload, checkCommit } = await setup();
  let injected = false;
  vi.mocked(rm).mockImplementation(async (path, options) => {
    const target = kind === "lock" ? path === db + ".lock"
      : String(path).startsWith(db + ".") && String(path).endsWith(".tmp");
    if (target && !injected) {
      injected = true;
      throw Object.assign(new Error("Synthetic transient cleanup failure"), { code: "EPERM" });
    }
    return fs.rm(path, options);
  });
  const id = await upload();
  expect(injected).toBe(true);
  await checkCommit(id);
  const project = gensolDemo.projects[0]!;
  await reopen().updateProjectDecision(company, project.id, "continue", "exit");
  const data = await createLocalStore(db).read();
  expect(data.projects[0]!.decision).toBe("exit");
  expect(data.auditLogs).toMatchObject([{ recordId: project.id, oldValue: "continue", newValue: "exit" }]);
  await checkCommit(id);
});
