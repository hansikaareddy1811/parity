"use server";

import { isDeepStrictEqual } from "node:util";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { covenantLimits, shownLimits } from "@/lib/covenants";
import { ReviewError } from "@/lib/drafts";
import { privateRepository } from "@/lib/session";
import { simulateAvailableDebt } from "@/engine/partial";
import { debtAssumptions, getActiveCompanyData, prepareProfile, type ActionResult } from "@/lib/workspace";

const scenarioInput = z.object({
  companyId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  assumptions: debtAssumptions.strict(),
  computedImpact: z.record(z.string(), z.json()),
});

export async function saveDebtScenario(
  companyId: string, name: string, assumptions: unknown, computedImpact: unknown,
): Promise<ActionResult> {
  const parsed = scenarioInput.safeParse({ companyId, name, assumptions, computedImpact });
  if (!parsed.success) return { ok: false, error: "Check the scenario name and assumptions." };
  const active = await getActiveCompanyData();
  if (active?.company.id !== companyId) return { ok: false, error: "The active company changed." };

  if (active.company.isDemo) return { ok: false, error: "Demo scenarios are stored in this browser." };
  const repository = await privateRepository(companyId);
  if (!repository) return { ok: false, error: "Sign in to save scenarios." };
  const input = parsed.data;
  try {
    await repository.saveScenario(companyId, (profile) => {
      const current = prepareProfile(profile);
      if (!current.loans.length || !current.periodLabel) throw new Error("Missing verified loans or reporting period");
      const { loans, covenants, statement, portfolio } = current;
      const { applyFreedCash, principalPaydownFromCash } = input.assumptions;
      const available = applyFreedCash ? portfolio.freedCashFromExits : 0;
      if (principalPaydownFromCash !== available) throw new Error("Stale exit proceeds");

      // Compare the preview for staleness, then store only the server's recomputation.
      const impact = simulateAvailableDebt(loans, covenants, statement, input.assumptions);
      if (!isDeepStrictEqual(input.computedImpact, impact)) throw new Error("Stale simulation");
      return {
        name: input.name,
        assumptionsJson: {
          ...input.assumptions,
          periodLabel: current.periodLabel,
          periodEnd: current.periodEnd,
          exitProjectIds: current.projects.filter((p) => applyFreedCash && p.decision === "exit").map((p) => p.id),
        },
        computedImpactJson: impact,
      };
    });
  } catch {
    return { ok: false, error: "Could not save this scenario. Refresh the debt figures and try again." };
  }
  revalidatePath("/debt");
  return { ok: true };
}

const covenantInput = z.object({ companyId: z.uuid(), loanId: z.uuid(), expected: shownLimits, next: covenantLimits });

/** Add, change or remove the covenants of one verified facility. A blank limit removes that covenant. */
export async function saveCovenants(companyId: string, loanId: string, expected: unknown, next: unknown): Promise<ActionResult> {
  const input = covenantInput.safeParse({ companyId, loanId, expected, next });
  if (!input.success) return { ok: false, error: "Enter each limit as a multiple above zero, such as 1.25, or leave it blank." };
  const active = await getActiveCompanyData();
  if (active?.company.id !== companyId) return { ok: false, error: "The active company changed. Reload this page." };
  if (active.company.isDemo) return { ok: false, error: "Demo covenants are read-only." };
  const repository = await privateRepository(companyId);
  if (!repository) return { ok: false, error: "Sign in to edit covenants." };
  try {
    await repository.saveCovenants(companyId, loanId, input.data.expected, input.data.next);
  } catch (error) {
    return { ok: false, error: error instanceof ReviewError ? error.message : "Could not save these covenants. Please try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
