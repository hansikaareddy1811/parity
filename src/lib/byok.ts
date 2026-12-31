export const providers = {
  groq: { label: "Groq", url: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  openrouter: { label: "OpenRouter", url: "https://openrouter.ai/api/v1", model: "meta-llama/llama-3.3-70b-instruct:free" },
  openai: { label: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  gemini: { label: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
} as const;

export type Provider = keyof typeof providers;
export type Byok = { provider: Provider; model: string; apiKey: string };
export const isProvider = (value: unknown): value is Provider =>
  typeof value === "string" && Object.hasOwn(providers, value);

// Models known to accept images. An unlisted model is treated as text-only so a scan is never sent in vain.
const visionModels: Record<Provider | "ollama", RegExp> = {
  gemini: /^(?:models\/)?gemini-(?!.*(?:embedding|tts|audio|live))/i,
  openai: /^(?:chatgpt-4o|gpt-4o(?!.*(?:audio|realtime|transcribe|tts|search))|gpt-4\.1|gpt-4-turbo|gpt-5|o1(?!-(?:mini|preview))|o3(?!-mini)|o4)/i,
  openrouter: /\/(?:gemini-|gpt-4o|gpt-4\.1|gpt-5|claude-|pixtral|llama-4|gemma-3-(?!1b|n))|vision|-vl(?:-|:|$)/i,
  groq: /llama-4-|vision|-vl(?:-|$)/i,
  ollama: /^(?:gemma4|gemma3(?!:(?:270m|1b))|llava|bakllava|moondream|minicpm-v|granite3\.2-vision)|vision|vl(?:-|:|$)/i,
};
export const visionProviders = ["gemini", "openai"] as const satisfies readonly Provider[];
export const openRouterVision = "google/gemini-2.5-flash";
export function isVisionModel(provider: string, model: string) {
  return Object.hasOwn(visionModels, provider) && visionModels[provider as keyof typeof visionModels].test(model.trim());
}

export function clean(value: string) {
  return value.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

export function parseByok(value: unknown): Byok | null {
  if (!value || typeof value !== "object") return null;
  const { provider, model, apiKey } = value as Partial<Byok>;
  if (!isProvider(provider) || typeof apiKey !== "string" || typeof model !== "string") return null;
  const token = clean(apiKey);
  const id = clean(model);
  if (!/^[\x21-\x7e]{1,1024}$/.test(token) || !/^[\w./:@-]{1,180}$/.test(id) || id === token) return null;
  return { provider, model: id, apiKey: token };
}

const key = (userId?: string) => "parity:byok:" + (userId || "anon");
const changed = "parity:byok-changed";

export function readByok(userId?: string) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key(userId));
    if (raw === null) return null;
    const parsed = parseByok(JSON.parse(raw));
    if (parsed) return parsed;
  } catch { /* Bad JSON or unavailable storage. */ }
  try { window.localStorage.removeItem(key(userId)); } catch { /* Storage disabled. */ }
  return null;
}

export function saveByok(value: Byok, userId?: string) {
  const config = parseByok(value);
  if (!config || typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(config));
    window.dispatchEvent(new Event(changed));
    return true;
  } catch { return false; }
}

export function clearByok(userId?: string) {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(key(userId));
    window.dispatchEvent(new Event(changed));
    return true;
  } catch { return false; }
}

export function subscribeByok(userId: string | undefined, notify: () => void) {
  if (typeof window === "undefined") return () => {};
  const sync = (event: StorageEvent) => {
    if (event.key === null || event.key === key(userId)) notify();
  };
  window.addEventListener("storage", sync);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(changed, notify);
  };
}

export function getByokHeaders(userId?: string, draft?: Byok): Record<string, string> {
  const config = draft ? parseByok(draft) : readByok(userId);
  return config ? {
    "x-ai-provider": config.provider, "x-ai-model": config.model, "x-ai-api-key": config.apiKey,
  } : {};
}
