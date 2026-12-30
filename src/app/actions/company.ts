"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { insertCompany } from "@/db/repository";
import { profileInput } from "@/db/review";
import { getViewer, privateRepository } from "@/lib/session";
import { activeCompanyCookie, type ActionResult } from "@/lib/workspace";

async function select(id: string): Promise<ActionResult> {
  (await cookies()).set(activeCompanyCookie, id, {
    httpOnly: true, path: "/", sameSite: "lax", secure: process.env.BETTER_AUTH_URL?.startsWith("https://"),
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function switchCompany(companyId: string): Promise<ActionResult> {
  if (!await getViewer()) return { ok: false, error: "Sign in to select a private company." };
  if (companyId === "gensol-demo") return select(companyId);
  const id = z.uuid().safeParse(companyId);
  const repository = id.success ? await privateRepository(id.data) : null;
  if (!repository || !await repository.getVerifiedProfile(companyId)) return { ok: false, error: "Company unavailable." };
  return select(companyId);
}

export async function createCompany(input: unknown): Promise<ActionResult> {
  const user = await getViewer();
  if (!user) return { ok: false, error: "Sign in to create a company." };
  const parsed = profileInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Enter a name, industry and valid year end (MM-DD)." };
  try {
    const id = await insertCompany(user.id, parsed.data);
    return await select(id);
  } catch {
    return { ok: false, error: "Could not create the company. Check your connection and try again." };
  }
}
