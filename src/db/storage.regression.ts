import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { gensolDemo } from "./gensol-demo";
import { createLocalStore } from "./local-store";
import { createLocalRepository } from "./repository";
import type { DatabaseRows } from "./schema";

// Real files and repositories. Intercept one syscall at a time for faults that would
// otherwise require a full disk, OS permission changes, or a race with the test runner.
vi.mock("node:fs/promises", async importActual => {
  const fs = await importActual<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename), writeFile: vi.fn(fs.writeFile), rm: vi.fn(fs.rm) };
});
afterEach(() => { vi.resetAllMocks(); });

const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const company = gensolDemo.companies[0]!;
const project = gensolDemo.projects[0]!;
const simulation = (name: string) => ({ name, assumptionsJson: {}, computedImpactJson: {} });

async function sandbox() {
  const dir = await mkdtemp(join(tmpdir(), "helios-regression-store-"));
  onTestFinished(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(dir, "db.json");
  const reopen = () => createLocalRepository(createLocalStore(file));
  const bytes = () => readFile(file);
  const snapshot = async (): Promise<DatabaseRows> => JSON.parse((await bytes()).toString("utf8"));
  await reopen().replaceDemo(gensolDemo);
  const before = await bytes();
  const decide = () => reopen().updateProjectDecision(company.id, project.id, "continue", "exit");
  async function unchanged() {
    expect(await bytes()).toEqual(before);
    expect(await reopen().getVerifiedProfile(company.id)).toMatchObject({ projects: gensolDemo.projects });
    expect(await readdir(dir)).toEqual(["db.json"]);
  }
  return { dir, file, reopen, bytes, snapshot, decide, unchanged };
}

describe("Local repository contention", () => {
  it("commits only one decision and one audit entry across 32 opposing requests", async () => {
    const { reopen, snapshot } = await sandbox();
    const choices = Array.from({ length: 32 }, (_, i) => i % 2 ? "exit" as const : "review" as const);
    const writes = await Promise.allSettled(choices.map(choice =>
      reopen().updateProjectDecision(company.id, project.id, "continue", choice)));
    const accepted = choices.filter((_, i) => writes[i]?.status === "fulfilled");
    expect(accepted.length).toBeGreaterThan(0);
    expect(new Set(accepted).size).toBe(1);
    for (const result of writes) {
      if (result.status === "rejected") expect(result.reason.message).toMatch(/locked|decision has changed/);
    }
    const final = await snapshot();
    expect(final.auditLogs).toEqual([expect.objectContaining({
      companyId: company.id, recordId: project.id, tableName: "projects",
      fieldName: "decision", oldValue: "continue", newValue: accepted[0], actor: "user_edit",
    })]);
    expect(final.projects[0]?.decision).toBe(accepted[0]);
    expect((await reopen().getWorkspace(company.slug))?.profile.projects).toEqual(final.projects);
  });

  it("keeps each company's accepted scenarios exactly once across parallel writes and retries after contention", async () => {
    const { reopen, snapshot } = await sandbox();
    const other = { ...company, id: randomUUID(), slug: "another-demo", name: "Another demo" };
    await reopen().replaceDemo({
      companies: [other], projects: [{ ...project, id: randomUUID(), companyId: other.id }],
      auditLogs: [], covenants: [], financialStatements: [], loans: [], scenarios: [],
      survivalProfiles: [], uploadedDocuments: [],
    });
    const requests = Array.from({ length: 24 }, (_, i) => ({
      target: i % 2 ? company : other, name: "Plan " + i,
    }));
    const submit = ({ target, name }: (typeof requests)[number]) => reopen().saveScenario(target.id, profile => {
      expect(profile.company.id).toBe(target.id);
      expect(profile.projects.every(p => p.companyId === target.id)).toBe(true);
      return simulation(name);
    });
    const batch = await Promise.allSettled(requests.map(submit));
    const committed = requests.filter((_, i) => batch[i]?.status === "fulfilled");
    expect(committed.length).toBeGreaterThan(0);
    expect((await snapshot()).scenarios.map(row => row.name).sort()).toEqual(committed.map(r => r.name).sort());
    for (const [index, result] of batch.entries()) {
      if (result.status === "rejected") {
        expect(result.reason.message).toMatch(/database is locked/);
        await submit(requests[index]!);
      }
    }
    for (const target of [company, other]) {
      const actual = (await reopen().getWorkspace(target.slug))!.scenarios.map(row => row.name);
      expect(actual.sort()).toEqual(requests.filter(r => r.target === target).map(r => r.name).sort());
    }
    expect(new Set((await snapshot()).scenarios.map(row => row.id)).size).toBe(requests.length);
  });

  it("returns the entire old snapshot to concurrent readers until rename and the new one afterwards", async () => {
    const { reopen, file, decide, snapshot, bytes } = await sandbox();
    const original = await bytes();
    const readers = () => Promise.all(Array.from({ length: 16 }, () => reopen().getVerifiedProfile(company.id)));
    const old = await reopen().getVerifiedProfile(company.id);
    let staged: Buffer | undefined;
    vi.mocked(rename).mockImplementationOnce(async (source, destination) => {
      expect(destination).toBe(file);
      staged = await readFile(source);
      expect(staged.equals(original)).toBe(false);
      expect(await bytes()).toEqual(original);
      for (const profile of await readers()) expect(profile).toEqual(old);
      await expect(reopen().saveScenario(company.id, () => simulation("Blocked"))).rejects.toThrow("locked");
      await fs.rename(source, destination);
    });
    await decide();
    expect(await bytes()).toEqual(staged);
    const persisted = await snapshot();
    expect(persisted.auditLogs).toHaveLength(1);
    expect(persisted.scenarios).toEqual([]);
    expect(persisted.projects[0]?.decision).toBe("exit");
    for (const profile of await readers()) expect(profile?.projects).toEqual(persisted.projects);
  });

  it("never exposes a committed decision without its audit record while 12 changes are made", async () => {
    const { reopen, snapshot } = await sandbox();
    for (let i = 0; i < 12; i++) {
      const previous = i % 2 ? "exit" : "continue";
      const next = i % 2 ? "continue" : "exit";
      const [, states] = await Promise.all([
        reopen().updateProjectDecision(company.id, project.id, previous, next),
        Promise.all(Array.from({ length: 6 }, snapshot)),
      ]);
      for (const state of states) {
        expect([i, i + 1]).toContain(state.auditLogs.length);
        expect(state.projects[0]?.decision).toBe(state.auditLogs.at(-1)?.newValue ?? project.decision);
      }
    }
    const saved = await snapshot();
    expect(saved.auditLogs).toHaveLength(12);
    expect((await reopen().getVerifiedProfile(company.id))?.projects).toEqual(gensolDemo.projects);
  });
});

describe("Persistence faults and recovery", () => {
  it("rolls back a throw after a derivation changes in-memory objects", async () => {
    const { reopen, unchanged, decide } = await sandbox();
    await expect(reopen().saveScenario(company.id, profile => {
      profile.company.name = "Discard me";
      profile.projects[0]!.decision = "exit";
      throw new Error("Derivation failed");
    })).rejects.toThrow("Derivation failed");
    await unchanged();
    await decide();
  });

  it.each([Infinity, -Infinity, NaN])("never serializes a non-finite impact (%s) to a missing value", async invalid => {
    const { reopen, unchanged } = await sandbox();
    await expect(reopen().saveScenario(company.id, () => ({
      ...simulation("Invalid"), computedImpactJson: { amount: invalid },
    }))).rejects.toThrow();
    await unchanged();
  });

  it("removes a partially written temporary database and releases the lock after disk exhaustion", async () => {
    const { file, decide, unchanged } = await sandbox();
    vi.mocked(writeFile).mockImplementationOnce(async path => {
      expect(String(path).startsWith(file + ".")).toBe(true);
      await fs.writeFile(path, '{"companies":[', { flag: "wx" });
      throw new Error("ENOSPC");
    });
    await expect(decide()).rejects.toThrow("ENOSPC");
    await unchanged();
    await decide();
  });

  it("rolls back a completed temporary file on rename failure and allows a fresh write", async () => {
    const { decide, unchanged } = await sandbox();
    vi.mocked(rename).mockRejectedValueOnce(new Error("EBUSY"));
    await expect(decide()).rejects.toThrow("EBUSY");
    await unchanged();
    await decide();
  });

  it("matches the acknowledged scenario count on reopen if lock removal fails after rename", async () => {
    const { reopen, file } = await sandbox();
    vi.mocked(rm).mockImplementationOnce(fs.rm).mockImplementationOnce(async (path, options) => {
      if (path === file + ".lock") throw new Error("EPERM");
      await fs.rm(path, options);
    });
    const [write] = await Promise.allSettled([reopen().saveScenario(company.id, () => simulation("Once"))]);
    if (write!.status === "rejected") expect(write!.reason.message).toBe("EPERM");
    const saved = (await reopen().getWorkspace(company.id))!.scenarios;
    expect(saved.map(row => row.name)).toEqual(write!.status === "fulfilled" ? ["Once"] : []);
  });

  it("preserves the last snapshot if the writer process exits during a transaction", async () => {
    const { file, bytes, decide, unchanged, snapshot } = await sandbox();
    const previous = await bytes();
    const script = [
      'import { createLocalRepository } from "./src/db/repository.ts";',
      'import { createLocalStore } from "./src/db/local-store.ts";',
      'const repo = createLocalRepository(createLocalStore(process.argv[1]));',
      'await repo.saveScenario(process.argv[2], () => process.exit(82));',
    ].join("\n");
    const child = spawnSync(process.execPath, [
      "--import", "tsx", "--input-type=module", "--eval", script, file, company.id,
    ], { timeout: 12000, windowsHide: true, encoding: "utf8" });
    expect(child.status, child.stderr).toBe(82);
    expect(await bytes()).toEqual(previous);
    // A crashed owner currently leaves a stale lock. Only remove our synthetic
    // lock after verifying the child exited and no subsequent writer got in.
    await expect(decide()).rejects.toThrow("locked");
    await fs.rm(file + ".lock");
    await unchanged();
    await decide();
    expect((await snapshot()).auditLogs).toHaveLength(1);
  }, 20000);
});

describe("Original document consistency", () => {
  const file = { fileName: "demo.csv", format: "csv" as const, bytes: Buffer.from("name,annualRevenue\nPlant,110") };
  const result = { extraction: { records: [{ kind: "project" as const, fields: {
    name: { value: "Plant", location: "A2", sourceExcerpt: "Plant", confidence: "high" as const },
    annualRevenue: { value: "110", location: "B2", sourceExcerpt: "110", confidence: "high" as const },
  } }], evidence: [], raw: {} } };

  it("links one exact original through competing imports of the same document", async () => {
    const { dir, reopen, snapshot } = await sandbox();
    const jobs = Array.from({ length: 12 }, () => reopen().importDocument(company.id, file, result));
    const writes = await Promise.allSettled(jobs);
    const accepted = writes.filter(r => r.status === "fulfilled");
    expect(accepted).toHaveLength(1);
    for (const job of writes) if (job.status === "rejected") expect(job.reason.message).toMatch(/locked|already/);
    const { uploadedDocuments } = await snapshot();
    expect(uploadedDocuments.map(d => d.id)).toEqual([accepted[0]!.value]);
    const folder = join(dir, "uploads", company.id);
    const names = await readdir(folder);
    expect(names).toEqual([uploadedDocuments[0]?.rawExtractedJson?.digest]);
    expect(await readFile(join(folder, names[0]!))).toEqual(file.bytes);
    expect((await reopen().getIntake(company.id))?.queue).toHaveLength(1);
  });

  it("keeps the retried original byte-for-byte after an interrupted original write", async () => {
    const { dir, reopen, bytes, snapshot } = await sandbox();
    const baseline = await bytes();
    vi.mocked(writeFile).mockImplementationOnce(async path => {
      await fs.writeFile(path, file.bytes.subarray(0, 3), { flag: "wx" });
      throw new Error("ENOSPC");
    });
    await expect(reopen().importDocument(company.id, file, result)).rejects.toThrow("ENOSPC");
    expect(await bytes()).toEqual(baseline);
    await reopen().importDocument(company.id, file, result);
    const document = (await snapshot()).uploadedDocuments[0]!;
    const digest = String(document.rawExtractedJson?.digest);
    expect(await readFile(join(dir, "uploads", company.id, digest))).toEqual(file.bytes);
  });

  it("leaves no untracked original when the database rejects an import under contention", async () => {
    const { dir, reopen, file: path, bytes } = await sandbox();
    const baseline = await bytes();
    await fs.writeFile(path + ".lock", "", { flag: "wx" });
    await expect(reopen().importDocument(company.id, file, result)).rejects.toThrow("locked");
    expect(await bytes()).toEqual(baseline);
    expect((await reopen().getIntake(company.id))?.queue).toEqual([]);
    const names = await readdir(dir, { recursive: true });
    expect(names.filter(name => name.startsWith("uploads") && /[0-9a-f]{64}$/.test(name))).toEqual([]);
  });
});
