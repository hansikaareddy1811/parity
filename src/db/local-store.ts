import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { validateDatabase } from "./local-schema";
import type { DatabaseRows } from "./schema";

const defaultFile = join(process.cwd(), ".data", "db.json");
type Original = { company: string; digest: string; bytes: Uint8Array };

// Cleanup cannot undo a committed rename. Retry transient failures without
// converting a successful write into a failed request that may be replayed.
async function cleanup(path: string) {
  try {
    await rm(path, { force: true });
  } catch {
    try {
      await rm(path, { force: true });
    } catch {
      console.warn("Local store cleanup failed. Check the data directory for leftover temporary files or locks.");
    }
  }
}

function emptyDatabase(): DatabaseRows {
  return {
    companies: [], uploadedDocuments: [], financialStatements: [], survivalProfiles: [],
    projects: [], loans: [], covenants: [], scenarios: [], auditLogs: [],
  };
}

/** A missing file is an empty store. Unreadable or invalid files must never be reset. */
export function createLocalStore(file = defaultFile) {
  async function read(): Promise<DatabaseRows> {
    let contents: string;
    try {
      // Runtime data must stay out of the Next.js deployment bundle.
      contents = await readFile(/* turbopackIgnore: true */ file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyDatabase();
      throw error;
    }
    try {
      return validateDatabase(JSON.parse(contents));
    } catch (cause) {
      throw new Error(`Invalid local database at ${file}. Original file left intact.`, { cause });
    }
  }

  // Serialize writers across processes. Readers see the previous or the next complete file.
  async function update(change: (data: DatabaseRows) => void | "verify-original", original?: Original) {
    await mkdir(dirname(file), { recursive: true });
    const lockPath = `${file}.lock`;
    const lock = await open(lockPath, "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") throw new Error(`Local database is locked at ${lockPath}`);
      throw error;
    });
    const temp = `${file}.${randomUUID()}.tmp`;
    let published: string | undefined;
    try {
      const data = await read();
      if (change(data) === "verify-original") {
        // A replay can repair an old partial upload, never replace the review or audit trail.
        if (!original) throw new Error("Original document required");
        return (await saveOriginal(original)) ? "restored" : "duplicate";
      }
      const json = JSON.stringify(validateDatabase(data), null, 2);
      if (original) published = await saveOriginal(original);
      await writeFile(temp, json + "\n", { flag: "wx", mode: 0o600, flush: true });
      await rename(temp, file);
    } catch (error) {
      if (published) await cleanup(published);
      throw error;
    } finally {
      await lock.close().catch(() => console.warn("Could not close the local store lock."));
      await cleanup(temp);
      await cleanup(lockPath);
    }
  }

  // Called under the database lock after validation and duplicate checks.
  // An interrupted earlier upload may have left an incomplete file at its digest.
  async function saveOriginal({ company, digest, bytes }: Original) {
    const dir = join(dirname(file), "uploads", company);
    await mkdir(dir, { recursive: true });
    const target = join(dir, digest);
    try {
      const existing = await readFile(/* turbopackIgnore: true */ target);
      if (existing.equals(bytes)) return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const temp = target + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, bytes, { flag: "wx", mode: 0o600, flush: true });
      await rename(temp, target);
      return target;
    } finally {
      await cleanup(temp);
    }
  }

  async function readOriginal({ company, digest }: Omit<Original, "bytes"> & { documentId: string }): Promise<Uint8Array | null> {
    if (!/^[a-f0-9]{64}$/.test(digest) || !/^[\w-]+$/.test(company)) return null;
    try {
      return new Uint8Array(await readFile(/* turbopackIgnore: true */ join(dirname(file), "uploads", company, digest)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  return { read, update, readOriginal };
}
