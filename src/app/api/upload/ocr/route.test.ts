import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const generate = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ viewer: { id: "fixture" } as { id: string } | null, repository: {} as object | null }));
vi.mock("ai", () => ({ generateObject: generate }));
vi.mock("@/lib/session", () => ({ getViewer: async () => session.viewer, privateRepository: async () => session.repository }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

beforeEach(() => {
  Object.assign(session, { viewer: { id: "fixture" }, repository: {} });
  for (const name of ["AI_PROVIDER", "GROQ_API_KEY", "OPENROUTER_API_KEY", "AI_API_KEY", "AI_MODEL", "AI_BASE_URL"]) vi.stubEnv(name, "");
});
afterEach(() => { generate.mockReset(); vi.unstubAllEnvs(); });

const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
function read(provider: string | null, model = "", bytes = png, extra: Record<string, string> = {}) {
  const body = new FormData();
  body.set("page", "4");
  body.set("text", "Balance Sheet");
  body.set("image", new File([Uint8Array.from(bytes)], "page.png", { type: "image/png" }));
  const headers: Record<string, string> = { "content-length": "900", ...extra };
  if (provider) Object.assign(headers, { "x-ai-provider": provider, "x-ai-model": model, "x-ai-api-key": "test-token" });
  return POST(new Request("http://localhost/api/upload/ocr", { method: "POST", body, headers }));
}

it("tells a text-only model's owner how to continue instead of sending the scan", async () => {
  const response = await read("groq", "llama-3.3-70b-versatile");
  expect(response.status).toBe(422);
  const body = await response.json();
  expect(body.code).toBe("VISION_REQUIRED");
  expect(body.error).toMatch(/llama-3.3-70b-versatile reads text only.*Gemini or OpenAI.*manually/);
  expect(generate).not.toHaveBeenCalled();
});

it("asks for a key when none is configured", async () => {
  const response = await read(null);
  expect([response.status, (await response.json()).code]).toEqual([428, "BYOK_REQUIRED"]);
});

it("sends one page image with its partial text and returns the transcription", async () => {
  generate.mockResolvedValueOnce({ object: { lines: ["Balance Sheet", "Total assets\t1,250.00"] } });
  const response = await read("gemini", "gemini-2.5-flash");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ page: 4, text: "Balance Sheet\nTotal assets   1,250.00" });
  const [text, image] = generate.mock.calls[0]![0].messages[0].content;
  expect(text.text).toContain("Balance Sheet");
  expect(image).toMatchObject({ type: "file", mediaType: "image/png" });
  expect([...image.data]).toEqual(png);
});

it("rejects other visitors, other formats and oversized images before calling a model", async () => {
  expect((await read("gemini", "gemini-2.5-flash", [1, 2, 3, 4])).status).toBe(415);
  expect((await read("gemini", "gemini-2.5-flash", png, { "content-length": "9000000" })).status).toBe(413);
  session.repository = null;
  expect((await read("gemini", "gemini-2.5-flash")).status).toBe(403);
  session.viewer = null;
  expect((await read("gemini", "gemini-2.5-flash")).status).toBe(401);
  expect(generate).not.toHaveBeenCalled();
});

it("reports an unusable reading without exposing provider details", async () => {
  generate.mockRejectedValueOnce(new Error("private details"));
  const response = await read("openai", "gpt-4o-mini");
  expect(response.status).toBe(502);
  expect((await response.json()).error).toMatch(/OpenAI did not return a usable reading of page 4/);
});
