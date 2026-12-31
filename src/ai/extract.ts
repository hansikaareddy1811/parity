import type { Config } from "@/lib/ai/request";
import type { Extraction } from "@/lib/drafts";
import { parseLedger, ParseError } from "./ledger";
import { manualDraft, mapPdf, MappingError, readPdf } from "./pdf";
import type { Reading } from "@/lib/document-reading";

export { mapPdf, MappingError, ParseError };
type Options = { reading?: Reading; manual?: boolean; yearEnd?: string };

export async function extractDocument(file: Uint8Array, format: "pdf" | "xlsx" | "csv", config?: Config, signal?: AbortSignal,
  { reading, manual, yearEnd }: Options = {}): Promise<Extraction> {
  try {
    if (format === "pdf" && manual) return await manualDraft(file);
    if (format === "pdf") return await mapPdf(await readPdf(file, reading), config, signal, yearEnd);
    return await parseLedger(file, format);
  } catch (error) {
    if (error instanceof MappingError || error instanceof ParseError) throw error;
    // Never expose raw parser messages, filenames, paths or snippets in logs or HTTP errors.
    throw new ParseError(format === "pdf"
      ? "Unable to read the PDF. Upload an unlocked searchable PDF or use a ledger template."
      : "Unable to read this ledger. Use an unmodified XLSX template or its UTF-8 CSV equivalent.");
  }
}
