import { expect, it, vi } from "vitest";
import { POST as upload } from "@/app/api/upload/route";
import { GET as provider } from "@/app/api/copilot/route";
import { createCompany, switchCompany } from "@/app/actions/company";
import { reviewDocument, updateCompanyProfile } from "@/app/actions/data";
import { updateProjectDecision } from "@/app/actions/capital";
import { saveDebtScenario } from "@/app/actions/debt";
import { getAccount, getViewer } from "./session";
import { getPanelData } from "./workspace";

const id = "6ab87aa5-6389-46fa-a5ec-7cb1cab3cf20";
const { neon, auth } = vi.hoisted(() => ({ neon: vi.fn(), auth: vi.fn() }));
vi.mock("@/db/index", () => ({ getNeonDb: neon }));
vi.mock("@/lib/auth", () => ({ getAuth: auth }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(), cookies: async () => ({ get: () => ({ value: id }) }),
}));

it("ignores an anonymous visitor's private company cookie without consulting Neon", async () => {
  expect(await getViewer()).toBeNull();
  expect(await getAccount()).toBeNull();
  expect((await getPanelData())?.company.isDemo).toBe(true);
  expect(auth).not.toHaveBeenCalled();
  expect(neon).not.toHaveBeenCalled();
});

it("refuses anonymous uploads, including preview and retry, before parsing", async () => {
  for (const headers of [new Headers(), new Headers({ "x-parity-preview": "1" }), new Headers({ "content-type": "application/json" })]) {
    const request = new Request("http://localhost/api/upload", { method: "POST", headers, body: "{}" });
    expect((await upload(request)).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
  }
  expect((await provider()).status).toBe(401);
  expect(neon).not.toHaveBeenCalled();
});

it("rejects anonymous server actions even with valid identifiers", async () => {
  const profile = { name: "Test", industry: "Power", painPoints: [], fiscalYearEnd: "03-31" };
  const baseline = "0".repeat(64);
  const calls = [
    createCompany(profile), switchCompany(id), updateCompanyProfile(id, baseline, profile),
    reviewDocument(id, { documentId: id, revision: 1, baseline, edits: [], confirm: true }),
    updateProjectDecision(id, "exit", "review"),
    saveDebtScenario(id, "Plan", { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: false, principalPaydownFromCash: 0 }, {}),
  ];
  for (const result of await Promise.all(calls)) expect(result.ok).toBe(false);
  expect(neon).not.toHaveBeenCalled();
});
