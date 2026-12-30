import { z } from "zod";

const environment = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }).optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  AI_PROVIDER: z.string().optional(),
  AI_BASE_URL: z.string().optional(),
  AI_MODEL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
});

export function loadEnv(source: Record<string, string | undefined>) {
  const values = Object.fromEntries(Object.keys(environment.shape).map(key => [key, source[key]?.trim() || undefined]));
  const parsed = environment.safeParse(values);
  if (!parsed.success) {
    throw new Error("Invalid server configuration for " + parsed.error.issues.map(i => i.path[0]).join(", "));
  }
  return parsed.data;
}

export const env = loadEnv(process.env);
