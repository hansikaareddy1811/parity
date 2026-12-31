import { clean, isProvider, parseByok, providers, type Byok } from "../byok";

export type Config = { provider: Byok["provider"] | "ollama"; model: string; label: string; baseURL: string; apiKey: string };
export type Resolution = Config | { provider: string; error: string; invalid?: boolean };

export function resolveAI(headers?: Headers): Resolution {
  if (headers && ["x-ai-provider", "x-ai-model", "x-ai-api-key"].some(h => headers.has(h))) {
    const provider = headers.get("x-ai-provider");
    const config = parseByok({ provider, apiKey: headers.get("x-ai-api-key"),
      model: headers.get("x-ai-model") ?? (isProvider(provider) ? providers[provider].model : "") });
    if (!config) return { provider: "unknown", invalid: true, error: "Check your provider, model and API key." };
    const { label, url } = providers[config.provider];
    return { ...config, label, baseURL: url };
  }
  const env = process.env;
  const provider = env.AI_PROVIDER?.trim() ||
    (env.GROQ_API_KEY?.trim() ? "groq" : env.OPENROUTER_API_KEY?.trim() ? "openrouter" : "");
  const unavailable = { provider: "local", error: "Add your own API key (BYOK)" };
  if (provider === "ollama" && process.env.NODE_ENV !== "development") return unavailable;
  if (!isProvider(provider) && provider !== "ollama") return unavailable;
  const preset = provider === "ollama"
    ? { url: "http://localhost:11434/v1", label: "Ollama", model: "gemma4:26b-a4b" } : providers[provider];
  const model = clean(env.AI_MODEL || "") || preset.model;
  const baseURL = (env.AI_BASE_URL?.trim() || preset.url).replace(/\/+$/, "");
  const endpoint = URL.canParse(baseURL) ? new URL(baseURL) : null;
  const local = endpoint && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    && ["http:", "https:"].includes(endpoint.protocol) && endpoint.pathname === "/v1"
    && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash;
  if (provider === "ollama" ? !local : baseURL !== preset.url) {
    return { provider, error: "AI_BASE_URL does not match " + preset.label + ". Check the server configuration." };
  }
  const scoped = provider === "groq" ? env.GROQ_API_KEY : provider === "openrouter" ? env.OPENROUTER_API_KEY : "";
  const apiKey = clean(env.AI_API_KEY || "") || clean(scoped || "") || (provider === "ollama" ? "ollama" : "");
  if (!apiKey) return { provider, error: "Set AI_API_KEY on the server to use " + preset.label + "." };
  if (!/^[\w./:@-]{1,180}$/.test(model) || model === apiKey) return { provider, error: "Check AI_MODEL on the server." };
  return { provider, label: preset.label, baseURL, model, apiKey };
}

export class ProviderError extends Error {
  constructor(config: Config, readonly status: number) {
    const { label, model } = config;
    super(status === 401 || status === 403 ? "Invalid or revoked API key for " + label + "."
      : status === 404 ? "Model '" + model + "' not found or unavailable on " + label + "."
      : status === 429 ? "Rate limit or quota exceeded on " + label + ". Wait a moment or switch provider."
      : status === 504 ? "Request timed out reaching " + label + ". Please retry."
      : label + " is unavailable. Please retry.");
  }
}

// Capture only safe diagnostics before the SDK wraps upstream errors.
export async function runAI<T>(config: Config | undefined, parent: AbortSignal | undefined, ms: number,
  run: (signal: AbortSignal, send: typeof fetch) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), ms);
  let failure: ProviderError | undefined;
  const send: typeof fetch = async (url, options) => {
    try {
      const res = await fetch(url, { ...options, signal, redirect: "error", cache: "no-store" });
      if (res.ok || !config) return res;
      failure = new ProviderError(config, res.status);
    } catch {
      if (config) failure = new ProviderError(config, 504);
    }
    throw failure ?? new Error("Provider unavailable.");
  };
  try {
    const result = await run(signal, send);
    if (failure) throw failure;
    return result;
  } catch (err) {
    if (failure) throw failure;
    if (config && signal.aborted) throw new ProviderError(config, 504);
    throw err;
  } finally { clearTimeout(timer); }
}
