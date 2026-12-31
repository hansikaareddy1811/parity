"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { simulateSurvival } from "@/engine/survival";
import { ReviewError } from "@/lib/drafts";
import { outlook } from "@/lib/outlook";
import { savedTurnaround, turnaroundPlan } from "@/lib/planning";
import { privateRepository } from "@/lib/session";
import { selectedTerms } from "@/lib/turnaround";
import { getActiveCompanyData, planningData, prepareProfile, type ActionResult } from "@/lib/workspace";

const planInput = z.object({ companyId: z.uuid(), revision: z.int().nonnegative(), plan: turnaroundPlan });

/** Save forecast edits, actual weeks and the selected debt scenario. The confirmed 13-week schedule never changes. */
export async function saveTurnaroundPlan(companyId: string, revision: number, plan: unknown): Promise<ActionResult> {
  const input = planInput.safeParse({ companyId, revision, plan });
  if (!input.success) return { ok: false, error: "Check each weekly figure before saving." };
  const workspace = await getActiveCompanyData();
  if (workspace?.company.id !== companyId) return { ok: false, error: "The active company changed. Reload Survival." };
  if (workspace.company.isDemo) return { ok: false, error: "Demo forecasts are stored in this browser." };
  const repository = await privateRepository(companyId);
  if (!repository) return { ok: false, error: "Sign in to save this plan." };
  const { plan: next } = input.data;
  try {
    await repository.saveTurnaround(companyId, revision, (profile, scenarios) => {
      const current = planningData(profile, scenarios);
      // Read the draft exactly as the page will read it back. A change means it was made against older records.
      const { survival, schedule } = prepareProfile(profile);
      const { plan: applied } = savedTurnaround([{ assumptionsJson: { kind: "turnaround_plan", revision: 1, plan: next } }],
        { schedule: survival && schedule, workingCapital: survival?.workingCapital ?? false });
      const terms = selectedTerms(current, next.scenarioId);
      if (next.scenarioId && !terms) throw new ReviewError("That debt scenario is no longer saved. Reload before saving.");
      const result = outlook({ ...current, survival, schedule }, applied, applied.debtBasis === "restructured" ? terms?.terms : null);
      if (!result || applied.scheduleStart !== next.scheduleStart || result.forecast.completed.length !== next.actuals.length) {
        throw new ReviewError("The cash schedule changed. Reload before saving.");
      }
      const { adjustedDayZeroWeek, adjustedEndingCash } = simulateSurvival(result.profile, applied.controls);
      return {
        plan: applied,
        impact: {
          periodEnd: current.periodEnd, horizon: next.horizon, startingCash: result.forecast.startingCash,
          debtService: result.forecast.debtService, adjustedDayZeroWeek, adjustedEndingCash,
        },
      };
    });
  } catch (error) {
    return { ok: false, error: error instanceof ReviewError ? error.message : "Could not save this plan. Please try again." };
  }
  // The outlook is shared by every module and the header.
  revalidatePath("/", "layout");
  return { ok: true };
}
