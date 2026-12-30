import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { env } from "../lib/env";
import * as schema from "./schema";

function connect(url: string) {
  return drizzle(neon(url), { schema });
}
let db: ReturnType<typeof connect> | undefined;

export function getNeonDb() {
  if (!env.DATABASE_URL) throw new Error("Neon is not configured.");
  return db ??= connect(env.DATABASE_URL);
}
