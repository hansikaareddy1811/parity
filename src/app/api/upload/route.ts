import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveAI } from "@/lib/ai/request";
import { extractDocument, mapPdf, MappingError, ParseError } from "@/ai/extract";
import { blankStatements, readPages } from "@/ai/pdf";
import { readingInput, weakPages } from "@/lib/document-reading";
import { privateRepository, getViewer } from "@/lib/session";
import type { ImportResult } from "@/db/review";
import { ReviewError, type Extraction } from "@/lib/drafts";
import { activeCompanyKey } from "@/lib/workspace";

export const runtime = "nodejs";
export const maxDuration = 120;
const limit = 10 * 1024 * 1024;
const readingLimit = 3_200_000;
const retryInput = z.strictObject({
  companyId: z.uuid(), documentId: z.uuid(), revision: z.int().positive(), provider: z.string(), manual: z.literal(true).optional(),
});

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

const needKey = () => Response.json({ code: "BYOK_REQUIRED", error: "Add your own API key (BYOK) to map PDF text." }, { status: 428 });

// Stage 1 on its own. Null means unpdf could not open the file at all.
async function firstPass(bytes: Uint8Array) {
  try {
    return await readPages(bytes);
  } catch (error) {
    if (error instanceof ParseError) throw error;
    return null;
  }
}

function parseReading(value: FormDataEntryValue | null) {
  if (value === null) return undefined;
  if (typeof value !== "string" || value.length > readingLimit) return null;
  try {
    return readingInput.parse(JSON.parse(value));
  } catch { return null; }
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
  if (!Number.isSafeInteger(size) || size > limit + readingLimit + 65536) return fail("Choose a file up to 10 MB.", 413);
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
    const config = resolveAI(request.headers);
    if ("error" in config && config.invalid) return fail(config.error);
    const type = request.headers.get("content-type") ?? "";
    let result: ImportResult;
    let documentId: string;
    if (type.startsWith("application/json")) {
      if (preview || !companyId || !repository) return fail("Preview requires an uploaded file.", 400);
      const retry = retryInput.safeParse(await request.json().catch(() => null));
      if (!retry.success || retry.data.companyId !== companyId
        || !retry.data.manual && !("error" in config) && retry.data.provider !== config.provider) {
        return fail("Check the active company and configured provider.", 409);
      }
      const { revision, manual } = retry.data;
      if ("error" in config && !manual) return needKey();
      documentId = retry.data.documentId;
      const evidence = await repository.getMappingEvidence(companyId, documentId, revision);
      result = "error" in config || manual ? { extraction: blankStatements(evidence) }
        : await attempt(() => mapPdf(evidence, config, request.signal, profile?.company.fiscalYearEnd));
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
        return fail("Use an XLSX, UTF-8 CSV or PDF.", 415);
      }
      const selectedProvider = form.get("provider") ?? request.headers.get("x-ai-provider");
      if (format === "pdf" && !("error" in config) && selectedProvider && selectedProvider !== config.provider) {
        return fail("PDF provider changed. Reload Data Hub before sending text.", 409);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if ((format === "xlsx" && (bytes[0] !== 80 || bytes[1] !== 75))
        || (format === "pdf" && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-"))
        || (format === "csv" && bytes.includes(0))) return fail("The file content does not match its extension.", 415);
      const manual = format === "pdf" && form.get("manual") === "1";
      const reading = format === "pdf" ? parseReading(form.get("reading")) : undefined;
      if (reading === null) return fail("Check the page range and read the document again.");
      if (format === "pdf" && !manual) {
        if ("error" in config) return needKey();
        if (!selectedProvider && config.provider !== "ollama") return fail("Select the PDF provider in Data Hub.", 409);
        if (form.get("staged") === "1" && !reading?.pages.length) {
          // Tell the browser which pages need its fallback parser before any text reaches a model.
          try {
            const pages = await firstPass(bytes);
            const weak = pages && weakPages(pages, reading?.only);
            if (!weak || weak.length) {
              return Response.json({ extractionStatus: "needs_reading", weakPages: weak, pageCount: pages?.length ?? null },
                { headers: { "Cache-Control": "private, no-store" } });
            }
          } catch (error) {
            if (error instanceof ParseError) return fail(error.message, 422);
            throw error;
          }
        }
      }
      result = await attempt(() => extractDocument(bytes, format, "error" in config ? undefined : config, request.signal,
        { reading, manual, yearEnd: profile?.company.fiscalYearEnd }));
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
