import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAIStatus } from "@/ai/client";
import { extractDocument, mapPdf, MappingError, ParseError } from "@/ai/extract";
import { privateRepository, getViewer } from "@/lib/session";
import type { ImportResult } from "@/db/review";
import { ReviewError, type Extraction } from "@/lib/drafts";
import { activeCompanyKey } from "@/lib/workspace";

export const runtime = "nodejs";
const limit = 10 * 1024 * 1024;
const retryInput = z.strictObject({
  companyId: z.uuid(), documentId: z.uuid(), revision: z.int().positive(), provider: z.string(),
});

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

// Never let a stale browser silently move a local retry to a cloud provider.
function mappingAllowed(provider: unknown) {
  const selected = getAIStatus().provider;
  return provider === selected || (!provider && selected === "ollama");
}

async function attempt(run: () => Promise<Extraction>): Promise<ImportResult> {
  try {
    return { extraction: await run() };
  } catch (error) {
    if (error instanceof MappingError) return { error: error.message, evidence: error.evidence };
    if (error instanceof ParseError) return { error: error.message, evidence: null };
    throw error;
  }
}

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return fail("Open Data Hub to import a file.", 403);
  const size = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size > limit + 65536) return fail("Choose a file up to 10 MB.", 413);
  try {
    if (!await getViewer()) return fail("Sign in to upload a document.", 401);
    const selected = await activeCompanyKey();
    const repository = await privateRepository(selected);
    const preview = request.headers.get("x-parity-preview") === "1";
    if (!repository && !preview) return fail("Choose a private company before importing.", 403);
    const profile = await repository?.getVerifiedProfile(selected);
    if (profile?.company.isDemo && !preview) return fail("Demo profiles are read-only. Preview the file in Data Hub.", 403);
    if (!profile && !preview) return fail("Select a company before importing.", 409);
    const companyId = profile?.company.id;
    const type = request.headers.get("content-type") ?? "";
    let result: ImportResult;
    let documentId: string;
    if (type.startsWith("application/json")) {
      if (preview || !companyId || !repository) return fail("Preview requires an uploaded file.", 400);
      const retry = retryInput.safeParse(await request.json().catch(() => null));
      if (!retry.success || retry.data.companyId !== companyId || !mappingAllowed(retry.data.provider)) {
        return fail("Check the active company and configured provider.", 409);
      }
      const { revision } = retry.data;
      documentId = retry.data.documentId;
      const evidence = await repository.getMappingEvidence(companyId, documentId, revision);
      result = await attempt(() => mapPdf(evidence));
      await repository.retryMapping(companyId, documentId, revision, result);
    } else if (type.startsWith("multipart/form-data")) {
      const form = await request.formData().catch(() => null);
      if (!form || form.getAll("file").length !== 1) return fail("Upload one document at a time.");
      if (form.has("companyId") && form.get("companyId") !== companyId) return fail("Active company changed.", 409);
      const file = form.get("file");
      if (!(file instanceof File) || !file.size || file.size > limit) return fail("Choose a nonempty file up to 10 MB.");
      const fileName = file.name.split(/[\\/]/).at(-1) ?? "";
      const format = fileName.split(".").at(-1)?.toLowerCase();
      if (fileName.length > 160 || (format !== "xlsx" && format !== "csv" && format !== "pdf")) {
        return fail("Use an XLSX, UTF-8 CSV or searchable PDF.", 415);
      }
      if (format === "pdf" && !mappingAllowed(form.get("provider"))) {
        return fail("PDF provider changed. Reload Data Hub before sending text.", 409);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if ((format === "xlsx" && (bytes[0] !== 80 || bytes[1] !== 75))
        || (format === "pdf" && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-"))
        || (format === "csv" && bytes.includes(0))) return fail("The file content does not match its extension.", 415);
      result = await attempt(() => extractDocument(bytes, format));
      if (preview) {
        if ("error" in result) return fail(result.error, 422);
        return Response.json({ records: result.extraction.records }, { headers: { "Cache-Control": "private, no-store" } });
      }
      if (!companyId || !repository) return fail("Active company changed.", 409);
      documentId = await repository.importDocument(companyId, { fileName, format, bytes }, result);
    } else return fail("Choose a document in Data Hub.", 415);
    revalidatePath("/data");
    if ("error" in result) return Response.json({ documentId, error: result.error, extractionStatus: "failed" }, { status: 422 });
    return Response.json({ documentId, extractionStatus: "needs_review", count: result.extraction.records.length });
  } catch (error) {
    if (error instanceof ReviewError) return fail(error.message, 409);
    return fail("Import unavailable. The verified profile was left unchanged. Try again.", 503);
  }
}
