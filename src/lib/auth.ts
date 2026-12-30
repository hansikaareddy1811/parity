import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getNeonDb } from "@/db";
import * as schema from "@/db/auth-schema";
import { env } from "./env";

function database() {
  if (env.DATABASE_URL) return drizzleAdapter(getNeonDb(), { provider: "pg", schema });
  const dir = join(process.cwd(), ".data");
  mkdirSync(dir, { recursive: true });
  return new DatabaseSync(join(dir, "auth.sqlite"));
}

const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
  ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : undefined;

function initialize() {
  if (!env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL || (process.env.VERCEL && !env.DATABASE_URL)) {
    throw new Error("Configure authentication before enabling accounts.");
  }
  return betterAuth({
    appName: "Parity",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: database(),
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    socialProviders: google ? { google } : {},
    advanced: { cookiePrefix: "parity" },
    logger: { level: "error", log: () => console.error("Authentication service error.") },
  });
}

let ready: Promise<ReturnType<typeof initialize>> | undefined;

export function getAuth() {
  return ready ??= (async () => {
    const instance = initialize();
    if (!env.DATABASE_URL) await (await instance.$context).runMigrations();
    return instance;
  })().catch(error => { ready = undefined; throw error; });
}

// Defer the adapter and any local migration until an account endpoint is used.
export const auth = {
  async handler(request: Request) {
    try { return await (await getAuth()).handler(request); }
    catch {
      return Response.json({ message: "Sign-in is unavailable. Try again later or continue in the demo." },
        { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  },
};
