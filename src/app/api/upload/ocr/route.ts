import { transcribePage } from "@/ai/ocr";
import { ProviderError, resolveAI } from "@/lib/ai/request";
import { isVisionModel } from "@/lib/byok";
import { pageLimit } from "@/lib/document-reading";
import { getViewer, privateRepository } from "@/lib/session";
import { activeCompanyKey } from "@/lib/workspace";

export const runtime = "nodejs";
export const maxDuration = 120;
const limit = 3_200_000;
const signature = [0x89, 0x50, 0x4e, 0x47];

const reply = (status: number, body: object) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Transcribe one rendered page. Nothing is stored. The text returns to the browser for the import. */
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return reply(403, { error: "Open Data Hub to read a page." });
  const size = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size > limit + 65_536) return reply(413, { error: "This page image is too large to read." });
  if (!await getViewer()) return reply(401, { error: "Sign in to read a document." });
  if (request.headers.get("x-parity-preview") !== "1" && !await privateRepository(await activeCompanyKey())) {
    return reply(403, { error: "Choose a private company before importing." });
  }
  const config = resolveAI(request.headers);
  if ("error" in config) {
    return config.invalid ? reply(400, { error: config.error })
      : reply(428, { code: "BYOK_REQUIRED", error: "Add your own API key (BYOK) to read scanned pages." });
  }
  if (!isVisionModel(config.provider, config.model)) {
    return reply(422, { code: "VISION_REQUIRED",
      error: config.label + " · " + config.model + " reads text only. Switch to a vision model such as Gemini or OpenAI, or enter the figures manually." });
  }
  const form = await request.formData().catch(() => null);
  const image = form?.get("image");
  const page = Number(form?.get("page"));
  if (!(image instanceof File) || !Number.isInteger(page) || page < 1 || page > pageLimit) {
    return reply(400, { error: "Send one page image at a time." });
  }
  const bytes = new Uint8Array(await image.arrayBuffer());
  if (bytes.length > limit || signature.some((byte, index) => bytes[index] !== byte)) return reply(415, { error: "Send the page as a PNG image." });
  try {
    const text = await transcribePage(bytes, String(form!.get("text") ?? ""), config, request.signal);
    return reply(200, { page, text });
  } catch (error) {
    // The upstream status is safe to describe. Never return its body or the page text.
    if (error instanceof ProviderError) return reply(error.status === 429 ? 429 : 502, { error: error.message });
    return reply(502, { error: config.label + " did not return a usable reading of page " + page + ". Retry or enter its figures manually." });
  }
}
