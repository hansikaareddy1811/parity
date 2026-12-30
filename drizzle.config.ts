import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: [".env.local", ".env"], quiet: true });
const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("Set DATABASE_URL in .env.local to use Drizzle Kit.");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
});
