import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";

import { resolveAI, type Resolution } from "@/lib/ai/request";

export interface AIStatus {
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}

function statusOf(config: Resolution): AIStatus {
  if ("error" in config) {
    return { ok: false, provider: config.provider, model: "", message: config.error };
  }
  return { ok: true, provider: config.provider, model: config.model, message: config.label + " configured." };
}

export function getAIStatus() {
  return statusOf(resolveAI());
}

export function getAIModel(config: Resolution = resolveAI(), send: typeof fetch = fetch) {
  if ("error" in config) throw new Error(config.error);
  const adapter = createOpenAICompatible({
    name: config.provider,
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    // Both operations accept JSON only. Constrain local generation before Zod validation.
    transformRequestBody: config.provider === "ollama" ? body => ({
      ...body, response_format: body.response_format ?? { type: "json_object" },
    }) : undefined,
    fetch: (url, options) => send(url, { ...options, redirect: "error", cache: "no-store" }),
  });
  return adapter.chatModel(config.model);
}

// Listing models exercises the configured endpoint without sending a prompt or profile.
export async function checkAIConnection(): Promise<AIStatus> {
  const config = resolveAI();
  const status = statusOf(config);
  if ("error" in config) return status;
  const failed = (message: string) => ({ ...status, ok: false, message });
  try {
    const response = await fetch(config.baseURL + "/models", {
      headers: { Authorization: "Bearer " + config.apiKey },
      signal: AbortSignal.timeout(3500),
      cache: "no-store",
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403) {
      return failed(config.label + " rejected the credentials. Check AI_API_KEY.");
    }
    if (!response.ok) return failed(config.label + " is unavailable. Check the service and try again.");
    const body = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(await response.json());
    if (!body.data.some(({ id }) => id === config.model || (config.provider === "ollama" && id === config.model + ":latest"))) {
      return failed(config.provider === "ollama"
        ? "Ollama is running. Pull the configured model or change AI_MODEL."
        : "The selected model is unavailable on " + config.label + ". Check AI_MODEL.");
    }
    return { ...status, message: config.label + " connected." };
  } catch {
    return failed(config.provider === "ollama"
      ? "Ollama is unreachable. Start Ollama on the server and retry."
      : "Cannot reach " + config.label + ". Check the connection and retry.");
  }
}
