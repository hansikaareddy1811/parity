import { gensolDemo } from "./gensol-demo";
import { config } from "dotenv";

async function seed() {
  config({ path: [".env.local", ".env"], quiet: true });
  const { repository } = await import("./repository");
  await repository.replaceDemo(gensolDemo);
  console.log("Seeded synthetic FY25 demo in", process.env.DATABASE_URL?.trim() ? "Neon" : ".data/db.json");
  for (const [table, rows] of Object.entries(gensolDemo)) {
    console.log(`  ${table}: ${rows.length}`);
  }
}

seed().catch((error: unknown) => {
  console.error("Seed failed.", error instanceof Error ? error.name : "Unexpected error",
    error instanceof Error && "code" in error ? error.code : "Check the schema and connection.");
  process.exitCode = 1;
});
