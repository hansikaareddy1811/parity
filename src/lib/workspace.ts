import { cookies } from "next/headers";
import { cache } from "react";
import { z } from "zod";
import { privateRepository } from "./session";
import { prepareWorkspace } from "./prepare-workspace";
export { prepareWorkspace };

export const activeCompanyCookie = "helios-company";
export async function activeCompanyKey() {
  return (await cookies()).get(activeCompanyCookie)?.value ?? "gensol-demo";
}
export type ActionResult = { ok: true } | { ok: false; error: string };

export const debtAssumptions = z.object({
  rateReductionBps: z.number().min(0).max(600),
  tenureExtensionMonths: z.int().min(0).max(60),
  principalPaydownFromCash: z.union([
    z.number().nonnegative(),
    z.string().regex(/^(?:0|[1-9]\d*)\.\d{2}$/),
  ]),
  applyFreedCash: z.boolean(),
});

// React's cache is request scoped. No verified profile is shared across requests.
export const getActiveCompanyData = cache(async (companyId?: string) => {
  const selected = companyId ?? await activeCompanyKey();
  const repository = await privateRepository(selected);
  if (!repository) return null;
  const snapshot = await repository.getWorkspace(selected);
  if (!snapshot) return null;
  const workspace = prepareWorkspace(snapshot.profile);
  if (!workspace) return null;
  const scenarios = snapshot.scenarios.flatMap((scenario) => {
    const result = debtAssumptions.safeParse(scenario.assumptionsJson);
    return result.success ? [{ ...scenario, assumptionsJson: result.data }] : [];
  });
  return {
    ...workspace, financialStatements: snapshot.profile.financialStatements,
    companies: snapshot.companies, scenarios, sources: snapshot.sources, lastConfirmation: snapshot.lastConfirmation,
  };
});

export type Workspace = NonNullable<Awaited<ReturnType<typeof getActiveCompanyData>>>;

export const isSandboxRequest = cache(async () => {
  const selected = await activeCompanyKey();
  return !(await privateRepository(selected));
});

// Public pages also work on a fresh deployment without a seeded JSON file.
// Real incomplete companies must still reach the verified-profile empty state.
export const getPanelData = cache(async () => {
  if (!await isSandboxRequest()) return getActiveCompanyData();
  const { SANDBOX_PRESETS } = await import("@/sandbox/presets");
  const sample = SANDBOX_PRESETS["sample-ev"];
  return {
    ...prepareWorkspace(sample)!, financialStatements: sample.financialStatements,
    companies: [], scenarios: [], sources: {}, lastConfirmation: undefined,
  } satisfies Workspace;
});
