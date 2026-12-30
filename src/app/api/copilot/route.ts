import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { checkAIConnection, getAIStatus } from "@/ai/client";
import { answerQuestion, unavailable } from "@/ai/copilot";
import { getViewer } from "@/lib/session";
import { getActiveCompanyData } from "@/lib/workspace";

const headers = { "Cache-Control": "private, no-store" };
const requestSchema = z.strictObject({
  companyId: z.uuid(),
  provider: z.enum(["ollama", "groq", "openrouter"]),
  question: z.string().trim().min(1).max(1200),
});

export async function GET() {
  if (!await getViewer()) return Response.json({ ok: false, message: "Sign in to check the private provider." }, { status: 401, headers });
  const { ok, provider, message } = await checkAIConnection();
  return Response.json({ ok, provider, message }, { headers });
}

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")
    || Number(request.headers.get("content-length")) > 8192) return new Response(null, { status: 400 });
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response("Send a single question.", { status: 400 });
  const data = await getActiveCompanyData();
  if (!data || data.company.id !== parsed.data.companyId) {
    return new Response("Refresh the verified company profile.", { status: 409, headers });
  }
  // A stale drawer must not transmit a local question to a newly activated cloud provider.
  const status = getAIStatus();
  if (!status.ok || status.provider !== parsed.data.provider) {
    return new Response("Recheck the AI connection.", { status: 503, headers });
  }
  const stream = createUIMessageStream({
    async execute({ writer }) {
      const answers = await answerQuestion(data, parsed.data.question, request.signal);
      const id = crypto.randomUUID();
      writer.write({ type: "text-start", id });
      for (const [i, claim] of answers.entries()) {
        writer.write({ type: "text-delta", id, delta: (i ? "\n\n" : "") + claim });
      }
      writer.write({ type: "text-end", id });
    },
    onError: () => unavailable,
  });
  return createUIMessageStreamResponse({ stream, headers });
}
