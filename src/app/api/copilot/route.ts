import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { resolveAI } from "@/lib/ai/request";
import { checkAIConnection } from "@/ai/client";
import { answerQuestion, unavailable } from "@/ai/copilot";
import { getViewer } from "@/lib/session";
import { getActiveCompanyData } from "@/lib/workspace";

const headers = { "Cache-Control": "private, no-store" };
const requestSchema = z.strictObject({
  companyId: z.uuid(),
  provider: z.enum(["ollama", "groq", "openrouter", "openai", "gemini", "local"]),
  question: z.string().trim().min(1).max(1200),
  // Earlier questions resolve references such as "that loan". Answers are never accepted back.
  earlier: z.array(z.string().trim().min(1).max(300)).max(4).optional(),
});

export async function GET(request?: Request) {
  if (!await getViewer()) return Response.json({ ok: false, message: "Sign in to check the private provider." }, { status: 401, headers });
  const config = resolveAI(request?.headers);
  if ("error" in config) {
    if (config.invalid) return Response.json({error:config.error}, {status:400, headers});
    return Response.json({ok:true, provider:"local", message:"Verified records only"}, {headers});
  }
  if (request?.headers.has("x-ai-api-key")) return Response.json({ok:true, provider:config.provider, message:config.label}, {headers});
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
  const config = resolveAI(request.headers);
  if ("error" in config && config.invalid) return new Response(config.error, {status:400, headers});
  if (("error" in config ? "local" : config.provider) !== parsed.data.provider) {
    return new Response("Recheck the AI connection.", { status: 503, headers });
  }
  const stream = createUIMessageStream({
    async execute({ writer }) {
      const answers = await answerQuestion(data, parsed.data.question, request.signal, "error" in config ? null : config, parsed.data.earlier);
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
