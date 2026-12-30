"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { privateRepository } from "@/lib/session";
import { getActiveCompanyData, type ActionResult } from "@/lib/workspace";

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
