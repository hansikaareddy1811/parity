import { sql } from "drizzle-orm";
import { getNeonDb } from "@/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (env.DATABASE_URL) await getNeonDb().execute(sql`select 1`);
    return Response.json({
      status: "ok", db: env.DATABASE_URL ? "connected" : "local-fallback", timestamp: new Date().toISOString(),
    }, { headers });
  } catch {
    return Response.json({ status: "error", db: "unreachable" }, { status: 503, headers });
  }
}
