import { cookies } from "next/headers";
import { cache } from "react";
import { z } from "zod";
import type { SavedAssumptions, VerifiedProfile } from "@/db/repository";
import type { Sources } from "@/db/review";
import { currentOutlook } from "./outlook";
import { lenderTerms, savedPlan, savedTurnaround } from "./planning";
import { privateRepository } from "./session";
import { prepareProfile, prepareWorkspace } from "./prepare-workspace";
import type { IntegrityIssue } from "@/engine/reconciliation";
export { prepareProfile, prepareWorkspace };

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
  // Absent or null applies the rate cut and extension to every facility.
  loanId: z.uuid().nullable().optional(),
  // One lender's own terms replace the common ones. Absent in scenarios saved before v1.5.
  facilities: lenderTerms.optional(),
});

// Before v1.2, confirming a ledger replaced the balance sheet's debt. The two figures
// then agree by construction, so say so instead of reporting a clean reconciliation.
function overwrittenDebt(statementIds: string[], sources: Sources): IntegrityIssue[] {
  return statementIds.filter(id => sources[id]?.totalDebt?.fileName === "Verified loan ledger").map(id => ({
    id: "overwritten-" + id, kind: "period", item: "balanceSheet", title: "Balance sheet debt came from the loan ledger",
    detail: "An earlier version replaced the printed figure when the ledger was confirmed. Import the balance sheet again to reconcile both amounts.",
  }));
}

/** Verified records with the plans saved against them. A save recomputes from the same reading as the page. */
export function planningData<Row extends SavedAssumptions>(profile: VerifiedProfile, rows: readonly Row[]) {
  const workspace = prepareProfile(profile);
  const scenarios = rows.flatMap((scenario) => {
    const result = debtAssumptions.safeParse(scenario.assumptionsJson);
    return result.success ? [{ ...scenario, assumptionsJson: result.data }] : [];
  });
  const turnaround = savedTurnaround(rows, {
    schedule: workspace.survival && workspace.schedule, workingCapital: workspace.survival?.workingCapital ?? false,
  });
  return {
    ...workspace, scenarios, capitalPlan: savedPlan(rows), turnaround,
    // The confirmed schedule rolled on to the current week. `schedule` keeps the confirmed 13 weeks.
    survival: currentOutlook(workspace, turnaround.plan),
  };
}

// React's cache is request scoped. No verified profile is shared across requests.
export const getActiveCompanyData = cache(async (companyId?: string) => {
  const selected = companyId ?? await activeCompanyKey();
  const repository = await privateRepository(selected);
  if (!repository) return null;
  const snapshot = await repository.getWorkspace(selected);
  if (!snapshot) return null;
  const workspace = planningData(snapshot.profile, snapshot.scenarios);
  const issues = [...workspace.issues, ...overwrittenDebt(workspace.statementIds, snapshot.sources)];
  return {
    ...workspace, issues, financialStatements: snapshot.profile.financialStatements, documents: snapshot.documents,
    companies: snapshot.companies, sources: snapshot.sources, lastConfirmation: snapshot.lastConfirmation,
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
    capitalPlan: savedPlan([]), turnaround: savedTurnaround([], { schedule: sample.survivalProfile, workingCapital: true }), documents: [],
    companies: [], scenarios: [], sources: {}, lastConfirmation: undefined,
  } satisfies Workspace;
});
