import { ProviderError, resolveAI, runAI } from "@/lib/ai/request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const reply = (status: number, message: string) => Response.json({ ok: status === 200, message },
    { status, headers: { "Cache-Control": "no-store" } });
  if (request.headers.get("sec-fetch-site") === "cross-site") return reply(403, "Test the connection from Parity.");
  // This public form tests only a visitor's unsaved credentials. Never spend a server key.
  if (!request.headers.has("x-ai-api-key")) return reply(400, "Enter an API key.");
  const config = resolveAI(request.headers);
  if ("error" in config) return reply(400, config.error);
  try {
    await runAI(config, request.signal, 15_000, async (signal, send) => {
      const result = await send(config.baseURL + "/chat/completions", {
        method: "POST", signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
        body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: "Reply OK." }], max_tokens: 8 }),
      });
      const data = await result.json();
      if (!data?.choices?.[0]?.message) throw new Error();
    });
    return reply(200, config.label + " connection verified.");
  } catch (err) {
    if (err instanceof ProviderError) return reply(err.status, err.message);
    return reply(502, "Could not verify the model response. Please retry.");
  }
}
