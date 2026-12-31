"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { PrivateRepository } from "@/db/repository";
import { privateRepository } from "@/lib/session";
import { forecastInput, profileInput, reconciliationInput, reviewInput, type ReviewInput } from "@/db/review";
import { activeCompanyKey, prepareProfile, type ActionResult } from "@/lib/workspace";
import { ReviewError } from "@/lib/drafts";

async function save(companyId: string, write: (repository: PrivateRepository) => Promise<void>): Promise<ActionResult> {
  try {
    const selected = await activeCompanyKey();
    const repository = await privateRepository(selected);
    if (!repository) return { ok: false, error: "Sign in and select your company in Data Hub." };
    const active = await repository.getVerifiedProfile(selected);
    if (companyId !== active?.company.id) return { ok: false, error: "Active company changed. Reload Data Hub." };
    if (active.company.isDemo) return { ok: false, error: "Demo profiles are read-only." };
    await write(repository);
  } catch (error) {
    return { ok: false, error: error instanceof ReviewError ? error.message : "Could not save. Check the data and try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateCompanyProfile(companyId: string, baseline: string, profile: unknown): Promise<ActionResult> {
  const input = profileInput.safeParse(profile);
  if (!input.success || !z.string().length(64).safeParse(baseline).success) {
    return { ok: false, error: "Enter a company, industry and valid fiscal year end (MM-DD)." };
  }
  return save(companyId, repository => repository.editProfile(companyId, baseline, input.data));
}

export async function confirmForecast(companyId: string, input: unknown): Promise<ActionResult> {
  const parsed = forecastInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check each of the 13 weeks and all three day counts." };
  return save(companyId, repository => repository.confirmForecast(companyId, parsed.data, profile =>
    prepareProfile(profile).readiness.cashSchedule === "verified"));
}

export async function reconcileDebt(companyId: string, input: unknown): Promise<ActionResult> {
  const parsed = reconciliationInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Add an explanation of up to 500 characters or choose which figure governs." };
  return save(companyId, repository => repository.reconcileDebt(companyId, parsed.data));
}

export async function reviewDocument(companyId: string, changes: ReviewInput): Promise<ActionResult> {
  const input = reviewInput.safeParse(changes);
  if (!input.success) return { ok: false, error: "Check your edits and reload if the review changed." };
  // Missing or unreconciled records never block a confirmation. The engine must still accept every figure.
  return save(companyId, repository => repository.review(companyId, input.data, profile => Boolean(prepareProfile(profile))));
}
