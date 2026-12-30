import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const { env, execute } = vi.hoisted(() => ({
  env: { DATABASE_URL: "" }, execute: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ env }));
vi.mock("@/db", () => ({ getNeonDb: () => ({ execute }) }));
beforeEach(() => { execute.mockReset(); env.DATABASE_URL = "postgres://fixture"; });

it("checks connectivity and returns a fresh timestamp", async () => {
  execute.mockResolvedValue({});
  const result = await GET();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ status: "ok", db: "connected", timestamp: expect.any(String) });
  expect(execute).toHaveBeenCalledOnce();
  expect(result.headers.get("cache-control")).toBe("no-store");
});

it("never exposes a database error or falls back when a configured database fails", async () => {
  execute.mockRejectedValue(new Error("private connection details"));
  const result = await GET();
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ status: "error", db: "unreachable" });
});

it("does not query Neon in local mode", async () => {
  env.DATABASE_URL = "";
  const result = await GET();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ status: "ok", db: "local-fallback" });
  expect(execute).not.toHaveBeenCalled();
});
