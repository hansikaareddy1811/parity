import { z } from "zod";
import { getActiveCompanyData } from "@/lib/workspace";
import { computeSandbox } from "@/sandbox/compute";
import { parseOverlay } from "@/sandbox/overlay";
import { SANDBOX_PRESETS } from "@/sandbox/presets";
import { presetForYear } from "@/sandbox/years";
import { defaultYear, demoYears, presetIds } from "@/sandbox/types";
import { createDossier, stampDossier, type Dossier } from "./dossier";
import { sandboxReport } from "./sections";

const inputs = z.strictObject({
  scenarioId: z.union([z.uuid(), z.literal("baseline")]).optional(),
  revision: z.string().regex(/^[0-9a-f]{24}$/).optional(),
});
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const types = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function unavailable(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

async function storedSelection(request: Request) {
  const query = new URL(request.url).searchParams;
  const parsed = inputs.safeParse(Object.fromEntries(query));
  if (!parsed.success || query.size !== Object.keys(parsed.data).length) {
    return unavailable("Invalid dossier selection.", 400);
  }
  const data = await getActiveCompanyData();
  if (!data?.completeness.completed) return unavailable("Confirm at least one financial record in Data Hub first.", 409);
  const report = createDossier(data, parsed.data.scenarioId);
  if (!report) return unavailable("This scenario is unavailable for the active company.", 404);
  if (parsed.data.revision && parsed.data.revision !== report.revision) {
    return unavailable("The profile changed. Refresh the dossier before downloading.", 409);
  }
  return report;
}

const demoInputs = z.strictObject({
  year: z.enum(demoYears).default(defaultYear),
  workspace: z.object({ company: z.object({ id: z.string(), isDemo: z.literal(true) }) }),
  computed: z.object({ overlay: z.unknown() }),
  scenarioName: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u).default("Live projection"),
});

async function demoSelection(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return unavailable("Invalid origin.", 403);
  if (new URL(request.url).search || !request.body) return unavailable("Missing sandbox selection.", 400);
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return unavailable("Send a JSON sandbox selection.", 415);
  }

  // Cap actual streamed bytes as well as declared length before parsing a public request.
  const limit = 256 * 1024;
  const tooLarge = () => unavailable("Sandbox payload is too large.", 413);
  if (Number(request.headers.get("content-length")) > limit) return tooLarge();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  let payload: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return tooLarge();
      }
      json += decoder.decode(value, { stream: true });
    }
    payload = JSON.parse(json + decoder.decode());
  } catch {
    return unavailable("Invalid JSON.", 400);
  }

  // The client supplies the assumptions. Rebuild all figures from the matching public preset.
  const parsed = demoInputs.safeParse(payload);
  if (!parsed.success) return unavailable("Invalid sandbox selection.", 400);
  const { workspace, computed, scenarioName, year } = parsed.data;
  const id = presetIds.find(key => SANDBOX_PRESETS[key].company.id === workspace.company.id);
  if (!id) return unavailable("Unknown sandbox company.", 400);
  const overlay = parseOverlay(id, computed.overlay, year);
  if (!overlay) return unavailable("Invalid sandbox controls.", 400);
  const preset = presetForYear(id, year);
  return stampDossier(sandboxReport(computeSandbox(preset, overlay), scenarioName), preset.company.id);
}

export async function download(
  request: Request, extension: keyof typeof types, render: (report: Dossier) => Promise<Uint8Array<ArrayBuffer>>,
) {
  try {
    const report = await (request.method === "POST" ? demoSelection(request) : storedSelection(request));
    if (report instanceof Response) return report;
    const bytes = await render(report);
    return new Response(bytes, { headers: {
      ...headers,
      "Content-Disposition": 'attachment; filename="turnaround-dossier.' + extension + '"',
      "Content-Type": types[extension],
      "Content-Length": String(bytes.byteLength),
    } });
  } catch {
    return unavailable("Unable to generate the dossier. Refresh the preview and try again.", 500);
  }
}
