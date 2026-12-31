import { and, eq, getTableColumns, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { ReviewError } from "../lib/drafts";
import { getNeonDb } from "./index";
import { validateDatabase } from "./local-schema";
import type { createLocalStore } from "./local-store";
import {
  companies, uploadedDocuments, documentOriginals, financialStatements, survivalProfiles,
  projects, loans, covenants, scenarios, auditLogs, type DatabaseRows, type Company,
} from "./schema";

const children = { uploadedDocuments, financialStatements, survivalProfiles, projects, loans, covenants, scenarios, auditLogs };
const keys = Object.keys(children) as (keyof typeof children)[];
type Store = ReturnType<typeof createLocalStore>;
const own = (owner: string) => and(eq(companies.userId, owner), eq(companies.isDemo, false));

export async function listNeonCompanies(owner: string) {
  return getNeonDb().select({ id: companies.id, name: companies.name, slug: companies.slug, isDemo: companies.isDemo })
    .from(companies).where(own(owner)).orderBy(companies.createdAt, companies.id);
}

export async function insertNeonCompany(company: Company) {
  await getNeonDb().insert(companies).values(company);
}

// Restrict every child query at the database boundary, including indirect loan references.
// The shared lock keeps the read batch consistent with writers that claim the company revision.
async function load(owner: string, id: string) {
  const db = getNeonDb();
  const match = and(own(owner), eq(companies.id, id));
  const owned = db.select({ id: companies.id }).from(companies).where(match);
  const facilities = db.select({ id: loans.id }).from(loans).where(inArray(loans.companyId, owned));
  const [head, docs, statements, cash, portfolio, debt, terms, proposals] = await db.batch([
    db.select().from(companies).where(match).for("share"),
    db.select().from(uploadedDocuments).where(inArray(uploadedDocuments.companyId, owned)).orderBy(uploadedDocuments.createdAt, uploadedDocuments.id),
    db.select().from(financialStatements).where(inArray(financialStatements.companyId, owned)).orderBy(financialStatements.id),
    db.select().from(survivalProfiles).where(inArray(survivalProfiles.companyId, owned)),
    db.select().from(projects).where(inArray(projects.companyId, owned)).orderBy(projects.id),
    db.select().from(loans).where(inArray(loans.companyId, owned)).orderBy(loans.id),
    db.select().from(covenants).where(inArray(covenants.loanId, facilities)).orderBy(covenants.id),
    db.select().from(scenarios).where(inArray(scenarios.companyId, owned)).orderBy(scenarios.createdAt, scenarios.id),
  ]);
  if (!head[0]) throw new ReviewError("Company unavailable.");
  const { revision, ...company } = head[0];
  // Postgres returns timestamptz with a space. The domain uses ISO UTC in both stores.
  function utc<T extends { createdAt: string }>(row: T) {
    return { ...row, createdAt: new Date(row.createdAt).toISOString() };
  }
  const rows = validateDatabase({
    companies: [utc(company)], uploadedDocuments: docs.map(utc), financialStatements: statements.map(utc),
    survivalProfiles: cash, projects: portfolio, loans: debt, covenants: terms, scenarios: proposals.map(utc),
    auditLogs: [], // Append only. Prior audit history never needs to travel back to the application.
  });
  return { rows, revision };
}

// One bound JSON parameter per table, even for thousands of field-level audit entries.
// Table and column identifiers come exclusively from the Drizzle schema.
function records(key: keyof typeof children, rows: object[]) {
  const table = children[key];
  const columns = Object.entries(getTableColumns(table));
  const payload = rows.map(row => Object.fromEntries(columns.map(([field, column]) =>
    [column.name, Reflect.get(row, field)])));
  return sql`jsonb_populate_recordset(null::${table}, ${JSON.stringify(payload)}::jsonb)`;
}

function changes(before: DatabaseRows | null, after: DatabaseRows) {
  const statements: SQL[] = [];
  for (const key of keys) {
    const table = children[key];
    const previous = new Map<string, object>();
    for (const row of before?.[key] ?? []) previous.set(row.id, row);
    const inserted: object[] = [];
    const updated: object[] = [];
    for (const row of after[key]) {
      const old = previous.get(row.id);
      if (!old) inserted.push(row);
      else if (JSON.stringify(old) !== JSON.stringify(row)) updated.push(row);
      previous.delete(row.id);
    }
    // Only IDs from the owned, revision-checked snapshot can be removed or updated.
    if (previous.size) statements.unshift(sql`delete from ${table} where ${inArray(table.id, [...previous.keys()])}`);
    if (updated.length) {
      const fields = Object.values(getTableColumns(table)).filter(c => c.name !== "id").map(c => {
        const column = sql.identifier(c.name);
        return sql`${column} = src.${column}`;
      });
      statements.push(sql`update ${table} as dest set ${sql.join(fields, sql`, `)}
        from ${records(key, updated)} as src where dest.id = src.id`);
    }
    if (inserted.length) statements.push(sql`insert into ${table} select * from ${records(key, inserted)}`);
  }
  return statements;
}

export function createNeonStore(owner: string, id: string): Store {
  return {
    async read() { return (await load(owner, id)).rows; },
    async readOriginal({ documentId }) {
      const owned = getNeonDb().select({ id: companies.id }).from(companies).where(and(own(owner), eq(companies.id, id)));
      const [row] = await getNeonDb().select({ content: documentOriginals.content }).from(documentOriginals)
        .innerJoin(uploadedDocuments, eq(uploadedDocuments.id, documentOriginals.documentId))
        .where(and(eq(documentOriginals.documentId, documentId), inArray(uploadedDocuments.companyId, owned)));
      return row ? new Uint8Array(Buffer.from(row.content, "base64")) : null;
    },
    async update(change, original) {
      const db = getNeonDb();
      const { rows: before, revision } = await load(owner, id);
      const next = structuredClone(before);
      if (change(next) === "verify-original") return "duplicate";
      const after = validateDatabase(next);
      const company = after.companies[0];
      if (after.companies.length !== 1 || company?.id !== id || company.userId !== owner || company.isDemo) {
        throw new ReviewError("Company unavailable.");
      }
      const writes: SQL[] = [];
      if (original) {
        const doc = after.uploadedDocuments.find(row => row.rawExtractedJson?.digest === original.digest);
        if (!doc || original.company !== id) throw new ReviewError("Invalid document owner.");
        doc.fileUrl = "postgres://document/" + doc.id;
        writes.push(sql`insert into ${documentOriginals} (document_id, content_base64)
          values (${doc.id}, ${Buffer.from(original.bytes).toString("base64")}) on conflict (document_id) do nothing`);
      }
      for (const doc of after.uploadedDocuments) {
        if (doc.extractionStatus === "verified" && doc.rawExtractedJson &&
            before.uploadedDocuments.find(d => d.id === doc.id)?.extractionStatus !== "verified") {
          doc.rawExtractedJson.sequence = revision + 1;
        }
      }
      // Neon HTTP batches are transactions. A failed compare-and-swap must abort
      // the whole batch before even the first child write can run.
      const claim = sql`with claimed as (
        update ${companies} set revision = revision + 1, name = ${company.name},
          industry = ${company.industry}, fiscal_year_end = ${company.fiscalYearEnd},
          pain_points = ${JSON.stringify(company.painPoints)}::jsonb
        where id = ${id} and user_id = ${owner} and is_demo = false and revision = ${revision}
        returning id
      ) select 1 / count(*) from claimed`;
      try {
        await db.batch([db.execute(claim), ...[...changes(before, after), ...writes].map(q => db.execute(q))]);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "22012") {
          throw new ReviewError("The financial profile changed. Reload before saving.");
        }
        throw error;
      }
    },
  };
}

export async function replaceNeonDemo(fixture: DatabaseRows) {
  const seed = validateDatabase(fixture);
  const [company] = seed.companies;
  if (!company?.isDemo || company.userId || seed.companies.length !== 1) throw new Error("Expected one unowned demo.");
  const db = getNeonDb();
  await db.batch([
    db.delete(companies).where(and(eq(companies.id, company.id), eq(companies.slug, company.slug),
      eq(companies.isDemo, true), isNull(companies.userId))),
    db.insert(companies).values(company),
    ...changes(null, seed).map(q => db.execute(q)),
  ]);
}
