import { z } from "zod";
import { privateRepository } from "@/lib/session";
import { activeCompanyKey } from "@/lib/workspace";

export const runtime = "nodejs";

/** Return an original PDF to its owner for the review pane. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const missing = () => Response.json({ error: "Document unavailable." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const id = z.uuid().safeParse((await params).id);
  const selected = await activeCompanyKey();
  const repository = id.success ? await privateRepository(selected) : null;
  if (!id.success || !repository) return missing();
  const profile = await repository.getVerifiedProfile(selected);
  const original = profile ? await repository.getOriginal(profile.company.id, id.data) : null;
  if (!original) return missing();
  // Stream the file. A buffered response is limited to 4.5 MB on Vercel.
  return new Response(new Blob([Uint8Array.from(original.bytes)]).stream(), {
    headers: {
      "Content-Type": "application/pdf", "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
