"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ReviewError } from "@/lib/drafts";
import { capitalPlan } from "@/lib/planning";
import { privateRepository } from "@/lib/session";
import { workspaceTurnaround } from "@/lib/turnaround";
import { getActiveCompanyData, planningData, type ActionResult } from "@/lib/workspace";

const choice = z.enum(["continue", "review", "exit"]);
type Decision = z.infer<typeof choice>;
const selection = z.object({
  projectId: z.uuid(),
  decision: choice,
  expected: choice.optional(),
});

export async function updateProjectDecision(
  projectId: string, decision: Decision, expected?: Decision,
): Promise<ActionResult> {
  const input = selection.safeParse({ projectId, decision, expected });
  if (!input.success) return { ok: false, error: "Choose a valid project and decision." };
  const workspace = await getActiveCompanyData();
  if (workspace?.company.isDemo) return { ok: false, error: "Demo decisions are stored in this browser." };
  const project = workspace?.projects.find((row) => row.id === input.data.projectId);
  if (!workspace || !project) return { ok: false, error: "Project unavailable for this company." };

  const repository = await privateRepository(workspace.company.id);
  if (!repository) return { ok: false, error: "Sign in to edit this company." };
  try {
    // The panel sends the original decision. Compare it inside the repository lock.
    await repository.updateProjectDecision(workspace.company.id, project.id, input.data.expected ?? project.decision, input.data.decision);
  } catch {
    revalidatePath("/capital");
    return { ok: false, error: "Could not save this decision. Refresh the portfolio and try again." };
  }
  revalidatePath("/capital");
  revalidatePath("/debt");
  revalidatePath("/radar");
  revalidatePath("/dossier");
  return { ok: true };
}

const planInput = z.object({ companyId: z.uuid(), revision: z.int().nonnegative(), plan: capitalPlan });

/** Save proposals and limits as assumptions. The server recomputes the recommended plan it stores. */
export async function saveCapitalPlan(companyId: string, revision: number, plan: unknown): Promise<ActionResult> {
  const input = planInput.safeParse({ companyId, revision, plan });
  if (!input.success) return { ok: false, error: "Check the limits and each proposal before saving." };
  const workspace = await getActiveCompanyData();
  if (workspace?.company.id !== companyId) return { ok: false, error: "The active company changed. Reload Capital Allocation." };
  if (workspace.company.isDemo) return { ok: false, error: "Demo plans are stored in this browser." };
  const repository = await privateRepository(companyId);
  if (!repository) return { ok: false, error: "Sign in to save this plan." };
  const { plan: next } = input.data;
  try {
    await repository.savePlan(companyId, revision, (profile, scenarios) => {
      // The turnaround plan's debt terms take their cash first, so a proposal never spends it again.
      const current = planningData(profile, scenarios);
      const { claims, allocation } = workspaceTurnaround(current, { capital: next });
      return {
        plan: next,
        impact: { periodEnd: current.periodEnd, ...claims.review, allocation: claims.allocation, cashPool: allocation },
      };
    });
  } catch (error) {
    return { ok: false, error: error instanceof ReviewError ? error.message : "Could not save this plan. Please try again." };
  }
  revalidatePath("/capital");
  revalidatePath("/debt");
  revalidatePath("/radar");
  revalidatePath("/dossier");
  return { ok: true };
}
