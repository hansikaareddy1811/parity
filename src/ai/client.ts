import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";

const providers = {
  ollama: { url: "http://localhost:11434/v1", model: "gemma4:26b-a4b", label: "Ollama" },
  groq: { url: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", label: "Groq" },
  openrouter: { url: "https://openrouter.ai/api/v1", model: "qwen/qwen3.8-27b", label: "OpenRouter" },
};
const providerId = z.enum(["ollama", "groq", "openrouter"]);

export interface AIStatus {
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}

type Configuration = { provider: keyof typeof providers; label: string; baseURL: string; apiKey: string; model: string }
  | { provider: string; error: string };

function configuration(): Configuration {
  const selected = providerId.safeParse(process.env.AI_PROVIDER?.trim() || "ollama");
  if (!selected.success) {
    return { error: "Set AI_PROVIDER to ollama, groq or openrouter.", provider: "unknown" };
  }
  const provider = selected.data;
  const local = provider === "ollama";
  const { url, model: defaultModel, label } = providers[provider];
  const baseURL = (process.env.AI_BASE_URL?.trim() || url).replace(/\/+$/, "");
  const model = process.env.AI_MODEL?.trim() || defaultModel;
  const providerKey = provider === "groq" ? process.env.GROQ_API_KEY : provider === "openrouter" ? process.env.OPENROUTER_API_KEY : undefined;
  const apiKey = process.env.AI_API_KEY?.trim() || providerKey?.trim() || (local ? "ollama" : "");

  // A stale URL after a provider switch must never receive evidence or credentials.
  const endpoint = URL.canParse(baseURL) ? new URL(baseURL) : null;
  const localEndpoint = endpoint && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    && ["http:", "https:"].includes(endpoint.protocol) && endpoint.pathname === "/v1"
    && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash;
  if (!(local ? localEndpoint : baseURL === url)) {
    return { error: "AI_BASE_URL does not match " + label + ". Check the server configuration.", provider };
  }
  if (!apiKey) return { error: "Set AI_API_KEY on the server to use " + label + ".", provider };
  if (!/^[\w./:@-]{1,180}$/.test(model)) return { error: "Check AI_MODEL on the server.", provider };
  return { provider, baseURL, model, apiKey, label };
}

function statusOf(config: Configuration): AIStatus {
  if ("error" in config) {
    return { ok: false, provider: config.provider, model: "", message: config.error };
  }
  return { ok: true, provider: config.provider, model: config.model, message: config.label + " configured." };
}

export function getAIStatus() {
  return statusOf(configuration());
}

export function getAIModel() {
  const config = configuration();
  if ("error" in config) throw new Error(config.error);
  const adapter = createOpenAICompatible({
    name: config.provider,
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    // Both operations accept JSON only. Constrain local generation before Zod validation.
    transformRequestBody: config.provider === "ollama" ? body => ({
      ...body, response_format: body.response_format ?? { type: "json_object" },
    }) : undefined,
    fetch: (url, options) => fetch(url, { ...options, redirect: "error", cache: "no-store" }),
  });
  return adapter.chatModel(config.model);
}

// Listing models exercises the configured endpoint without sending a prompt or profile.
export async function checkAIConnection(): Promise<AIStatus> {
  const config = configuration();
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
