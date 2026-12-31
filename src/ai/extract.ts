import type { Config } from "@/lib/ai/request";
import type { Extraction } from "@/lib/drafts";
import { parseLedger, ParseError } from "./ledger";
import { mapPdf, MappingError, readPdf } from "./pdf";

export { mapPdf, MappingError, ParseError };

export async function extractDocument(file: Uint8Array, format: "pdf" | "xlsx" | "csv", config?: Config, signal?: AbortSignal): Promise<Extraction> {
  try {
    if (format === "pdf") return await mapPdf(await readPdf(file), config, signal);
    return await parseLedger(file, format);
  } catch (error) {
    if (error instanceof MappingError || error instanceof ParseError) throw error;
    // Never expose raw parser messages, filenames, paths or snippets in logs or HTTP errors.
    throw new ParseError(format === "pdf"
      ? "Unable to read the PDF. Upload an unlocked searchable PDF or use a ledger template."
      : "Unable to read this ledger. Use an unmodified XLSX template or its UTF-8 CSV equivalent.");
  }
}
