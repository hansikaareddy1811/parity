import { expect, it } from "vitest";
import { loadEnv } from "@/lib/env";

it("supports local startup with an omitted or blank database URL", () => {
  expect(loadEnv({}).DATABASE_URL).toBeUndefined();
  expect(loadEnv({ DATABASE_URL: " " }).DATABASE_URL).toBeUndefined();
});

it("validates optional PostgreSQL configuration without connecting", () => {
  const url = "postgresql://localhost/helios";
  expect(loadEnv({ DATABASE_URL: url }).DATABASE_URL).toBe(url);
  expect(() => loadEnv({ DATABASE_URL: "https://example.org" })).toThrow("DATABASE_URL");
});
