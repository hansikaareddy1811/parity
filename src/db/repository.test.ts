import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { gensolDemo } from "@/db/gensol-demo";
import { createLocalStore } from "@/db/local-store";
import { createLocalRepository } from "@/db/repository";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "helios-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "db.json");
  const store = createLocalStore(file);
  return { file, store, repo: createLocalRepository(store) };
}

it("seeds a missing database and restores an identical demo after changes", async () => {
  const { file, store, repo } = await setup();
  expect(await repo.getVerifiedProfile("gensol-demo")).toBeNull();
  await repo.replaceDemo(gensolDemo);
  const initial = await readFile(file, "utf8");
  expect(JSON.parse(initial)).toEqual(gensolDemo);
  await store.update((db) => {
    const companyId = db.companies[0]!.id;
    db.projects[0]!.decision = "exit";
    const loanId = randomUUID();
    db.loans.push({ ...db.loans[0]!, id: loanId, isVerified: false });
    db.covenants.push({ ...db.covenants[0]!, id: randomUUID(), loanId });
    db.scenarios.push({
      id: randomUUID(), companyId, name: "Saved simulation",
      assumptionsJson: {}, computedImpactJson: {}, createdAt: new Date().toISOString(),
    });
  });
  await repo.replaceDemo(gensolDemo);
  expect(await readFile(file, "utf8")).toEqual(initial);
});

it("scopes reads and reseeds to one company, including indirect loan covenants", async () => {
  const { store, repo } = await setup();
  await repo.replaceDemo(gensolDemo);
  const companyId = randomUUID();
  const loanId = randomUUID();
  await store.update((db) => {
    db.companies.push({ ...db.companies[0]!, id: companyId, slug: "other", isDemo: false });
    db.loans.push({ ...db.loans[0]!, companyId, id: loanId });
    db.covenants.push({ ...db.covenants[0]!, id: randomUUID(), loanId });
    db.financialStatements[0]!.isVerified = false;
    db.loans[0]!.isVerified = false;
  });
  const demo = await repo.getVerifiedProfile("gensol-demo");
  expect(demo?.financialStatements).toHaveLength(2);
  expect(demo?.loans).toHaveLength(3);
  expect(demo?.covenants).toEqual(gensolDemo.covenants.slice(1));
  const other = await repo.getVerifiedProfile("other");
  expect(other).toMatchObject({
    projects: [], financialStatements: [], survivalProfile: null,
    loans: [{ id: loanId }], covenants: [{ loanId }],
  });
  await repo.replaceDemo(gensolDemo);
  expect(await repo.getVerifiedProfile("other")).toEqual(other);
});

it("refuses to replace a non-demo company with the same slug", async () => {
  const { store, repo } = await setup();
  await store.update((db) => {
    db.companies.push({ ...gensolDemo.companies[0]!, isDemo: false });
  });
  await expect(repo.replaceDemo(gensolDemo)).rejects.toThrow("non-demo");
  expect((await store.read()).companies[0]?.isDemo).toBe(false);
});

it.each(["{", "{}", "null"])("preserves an invalid file (%s) on seed failure", async (raw) => {
  const { file, repo } = await setup();
  await writeFile(file, raw);
  await expect(repo.replaceDemo(gensolDemo)).rejects.toThrow("Invalid local database");
  expect(await readFile(file, "utf8")).toBe(raw);
});

it("leaves the previous snapshot intact on invalid updates or competing writes", async () => {
  const { file, store, repo } = await setup();
  await repo.replaceDemo(gensolDemo);
  await expect(store.update((db) => { db.loans = []; })).rejects.toThrow("Unknown loan");
  await expect(store.update((db) => { db.projects[0]!.riskScore = 11; })).rejects.toThrow();
  await expect(store.update((db) => { db.companies.push(db.companies[0]!); })).rejects.toThrow("slug");
  await writeFile(file + ".lock", "");
  await expect(repo.replaceDemo(gensolDemo)).rejects.toThrow("locked");
  expect(await store.read()).toEqual(gensolDemo);
});
