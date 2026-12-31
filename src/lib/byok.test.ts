import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearByok, getByokHeaders, isProvider, parseByok, providers, readByok, saveByok, subscribeByok } from "./byok";
import { POST } from "@/app/api/ai/test/route";
import { resolveAI, runAI } from "./ai/request";

const draft = { provider: "groq", model: "llama", apiKey: "test-token" } as const;
const data = new Map<string, string>();

beforeEach(() => {
  data.clear();
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    localStorage: { getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it("keeps accounts and anonymous visitors separate and clears only the departing account", () => {
  saveByok(draft);
  saveByok({ ...draft, apiKey: "second" }, "A");
  expect(readByok("B")).toBeNull();
  expect(getByokHeaders("A")["x-ai-api-key"]).toBe("second");
  expect(clearByok("A")).toBe(true);
  expect(data.has("parity:byok:A")).toBe(false);
  expect(getByokHeaders("A")).toEqual({});
  expect(readByok()).toEqual(draft);
});

it("cleans pasted model and secret and tests a draft without persisting it", () => {
  const headers = getByokHeaders(undefined, { ...draft, model: ' " llama " ', apiKey: " ' test-token ' " });
  expect(headers).toEqual({ "x-ai-provider":"groq", "x-ai-model":"llama", "x-ai-api-key":"test-token" });
  expect(data.size).toBe(0);
});

it.each(["{", "null", "{}", '{"provider":"groq"}', JSON.stringify({ ...draft, provider: "constructor" })])("discards invalid storage %s", raw => {
  data.set("parity:byok:anon", raw);
  expect(readByok()).toBeNull();
  expect(data.size).toBe(0);
});

it("handles server rendering and blocked storage", () => {
  vi.stubGlobal("window", undefined);
  expect(getByokHeaders()).toEqual({});
  expect(saveByok(draft)).toBe(false);
  vi.stubGlobal("window", {get localStorage() { throw new Error("blocked"); }});
  expect(clearByok()).toBe(false);
  expect(saveByok(draft)).toBe(false);
  expect(readByok()).toBeNull();
});

it("observes saves, clears and other tabs and detaches listeners", () => {
  const notify = vi.fn();
  const unsub = subscribeByok(undefined,notify);
  saveByok(draft);
  clearByok();
  window.dispatchEvent(Object.assign(new Event("storage"), { key:"parity:byok:anon" }));
  window.dispatchEvent(Object.assign(new Event("storage"), { key:"parity:byok:A" }));
  unsub();
  clearByok();
  expect(notify).toHaveBeenCalledTimes(3);
});

it.each(["unknown", "__proto__", "ollama", "constructor", "http://localhost"])("rejects %s even when the server has a key", provider => {
  vi.stubEnv("AI_PROVIDER","groq");
  vi.stubEnv("AI_API_KEY","server");
  expect(isProvider(provider)).toBe(false);
  expect(parseByok({...draft, provider})).toBeNull();
  expect(resolveAI(new Headers({"x-ai-provider":provider,"x-ai-api-key":"test"}))).toMatchObject({invalid:true});
});

it("prefers the explicit browser configuration and limits Ollama to development", () => {
  vi.stubEnv("AI_PROVIDER","ollama");
  vi.stubEnv("AI_BASE_URL","");
  vi.stubEnv("NODE_ENV","production");
  expect(resolveAI()).toHaveProperty("error");
  expect(resolveAI(new Headers(getByokHeaders(undefined,draft)))).toMatchObject(draft);
  vi.stubEnv("NODE_ENV","development");
  expect(resolveAI()).toMatchObject({ provider:"ollama" });
});

const testRequest = () => new Request("https://example.com/api/ai/test", { method:"POST", headers:getByokHeaders(undefined,draft) });

it.each([[401,"Invalid or revoked"], [403,"Invalid or revoked"], [404,"Model 'llama'"], [429,"quota exceeded"]] as const)("sanitizes HTTP %s", async (status, expected) => {
  vi.stubGlobal("fetch",vi.fn(async()=>new Response("test-token",{status})));
  const result = await POST(testRequest());
  const body = await result.text();
  expect(result.status).toBe(status);
  expect(body).toContain(expected);
  expect(body).not.toContain(draft.apiKey);
});

it("uses only the selected endpoint and never echoes network failures", async () => {
  const send = vi.fn().mockRejectedValue(new Error(draft.apiKey));
  vi.stubGlobal("fetch",send);
  const result = await POST(testRequest());
  expect(await result.json()).toEqual({ok:false,message:"Request timed out reaching Groq. Please retry."});
  expect(send).toHaveBeenCalledWith(providers.groq.url + "/chat/completions",expect.objectContaining({redirect:"error"}));
});

it.each([15_000,45_000])("aborts at %sms", async ms => {
  vi.useFakeTimers();
  const config=resolveAI(new Headers(getByokHeaders(undefined, draft)));
  if ("error" in config) throw new Error();
  const result=runAI(config,undefined,ms,signal=>new Promise((_,reject)=>signal.addEventListener("abort",reject)));
  const check=expect(result).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(ms);
  await check;
});
