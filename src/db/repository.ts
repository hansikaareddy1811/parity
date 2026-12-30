import { createHash, randomUUID } from "node:crypto";
import { ReviewError, type ReviewDocument } from "../lib/drafts";
import {
  applyReview, editCompany, queueItem, reviewInput, stage, verifiedSources,
  type ImportFile, type ImportResult, type ForecastInput, type ProfileInput, type ReviewInput, type Sources,
} from "./review";
import { env } from "../lib/env";
import { createNeonStore, insertNeonCompany, listNeonCompanies, replaceNeonDemo } from "./neon-store";
import { createLocalStore } from "./local-store";
import { validateDatabase } from "./local-schema";
import type {
  Company, Covenant, DatabaseRows, FinancialStatement, Loan, Project, Scenario, SurvivalProfile, UploadedDocument,
} from "./schema";

export interface VerifiedProfile {
  company: Company;
  financialStatements: FinancialStatement[];
  survivalProfile: SurvivalProfile | null;
  projects: Project[];
  loans: Loan[];
  covenants: Covenant[];
}

export interface WorkspaceSnapshot {
  profile: VerifiedProfile;
  sources: Sources;
  lastConfirmation?: string;
  companies: Pick<Company, "id" | "slug" | "name" | "isDemo">[];
  scenarios: Pick<Scenario, "id" | "name" | "createdAt" | "assumptionsJson">[];
}

export interface CompanyRepository {
  getIntake(idOrSlug: string): Promise<Intake | null>;
  confirmForecast(companyId: string, input: ForecastInput, validate: (profile: VerifiedProfile) => boolean): Promise<void>;
  editProfile(companyId: string, baseline: string, data: ProfileInput): Promise<void>;
  importDocument(companyId: string, file: ImportFile, result: ImportResult): Promise<string>;
  getMappingEvidence(companyId: string, documentId: string, revision: number): Promise<unknown>;
  retryMapping(companyId: string, documentId: string, revision: number, result: ImportResult): Promise<void>;
  review(companyId: string, input: ReviewInput, validate: (profile: VerifiedProfile) => boolean): Promise<void>;
  getVerifiedProfile(idOrSlug: string): Promise<VerifiedProfile | null>;
  getWorkspace(idOrSlug: string): Promise<WorkspaceSnapshot | null>;
  updateProjectDecision(
    companyId: string, projectId: string, expected: Project["decision"], decision: Project["decision"],
  ): Promise<void>;
  saveScenario(
    companyId: string,
    derive: (current: VerifiedProfile) => Pick<Scenario, "name" | "assumptionsJson" | "computedImpactJson">,
  ): Promise<void>;
  replaceDemo(fixture: DatabaseRows): Promise<void>;
}

function verifiedProfile(db: DatabaseRows, idOrSlug: string): VerifiedProfile | null {
  const company = db.companies.find((row) => row.id === idOrSlug)
    ?? db.companies.find((row) => row.slug === idOrSlug);
  if (!company) return null;
  const belongs = (row: { companyId: string }) => row.companyId === company.id;
  const loans = db.loans.filter((row) => belongs(row) && row.isVerified);
  const loanIds = new Set(loans.map((row) => row.id));
  return {
    company,
    financialStatements: db.financialStatements.filter((row) => belongs(row) && row.isVerified),
    survivalProfile: db.survivalProfiles.find(belongs) ?? null,
    projects: db.projects.filter(row => belongs(row) && row.isVerified),
    loans,
    covenants: db.covenants.filter((row) => loanIds.has(row.loanId)),
  };
}

// Mirror both foreign-key cascades, including loans that were never verified.
function removeCompany(db: DatabaseRows, id: string) {
  const facilities = new Set(db.loans.filter((row) => row.companyId === id).map((row) => row.id));
  const keep = (row: { companyId: string }) => row.companyId !== id;
  db.companies = db.companies.filter((row) => row.id !== id);
  db.uploadedDocuments = db.uploadedDocuments.filter(keep);
  db.financialStatements = db.financialStatements.filter(keep);
  db.survivalProfiles = db.survivalProfiles.filter(keep);
  db.projects = db.projects.filter(keep);
  db.loans = db.loans.filter(keep);
  db.covenants = db.covenants.filter((row) => !facilities.has(row.loanId));
  db.scenarios = db.scenarios.filter(keep);
  db.auditLogs = db.auditLogs.filter(keep);
}

export interface Intake {
  company: Company;
  baseline: string;
  queue: ReviewDocument[];
  needsForecast?: boolean;
  history: Pick<UploadedDocument, "id" | "fileName" | "createdAt">[];
  loans: Pick<Loan, "lenderName" | "principalOutstanding" | "maturityDate">[];
}

function revision(profile: VerifiedProfile) {
  return createHash("sha256").update(JSON.stringify(profile)).digest("hex");
}

function lockedProfile(db: DatabaseRows, id: string, baseline: string) {
  const profile = verifiedProfile(db, id);
  if (!profile || profile.company.id !== id || revision(profile) !== baseline) {
    throw new ReviewError("The financial profile changed. Reload Data Hub before saving.");
  }
  return profile;
}

function failedDocument(db: DatabaseRows, companyId: string, id: string, version: number) {
  const doc = db.uploadedDocuments.find(d => d.id === id && d.companyId === companyId);
  if (!doc || doc.extractionStatus !== "failed" || doc.rawExtractedJson?.revision !== version
    || !doc.rawExtractedJson.evidence) throw new ReviewError("Mapping is no longer pending. Reload Data Hub.");
  return doc;
}

export function createLocalRepository(store = createLocalStore()): CompanyRepository {
  return {
    async getIntake(idOrSlug) {
      const db = await store.read();
      const profile = verifiedProfile(db, idOrSlug);
      if (!profile) return null;
      const docs = db.uploadedDocuments.filter(d => d.companyId === profile.company.id).reverse();
      return {
        company: profile.company, baseline: revision(profile), needsForecast: !profile.survivalProfile,
        loans: profile.loans.map(({ lenderName, maturityDate, principalOutstanding }) =>
          ({ lenderName, maturityDate, principalOutstanding })),
        queue: docs.filter(d => d.rawExtractedJson?.revision && ["needs_review", "failed"].includes(d.extractionStatus))
          .map(queueItem),
        history: docs.filter(d => d.extractionStatus === "verified").map(({ id, fileName, createdAt }) =>
          ({ id, fileName, createdAt })),
      };
    },
    async confirmForecast(companyId, input, validate) {
      await store.update(db => {
        const profile = lockedProfile(db, companyId, input.baseline);
        const balance = profile.financialStatements.filter(s => s.statementType === "balance_sheet")
          .sort((a, b) => String(b.lineItemsJson?.periodEnd).localeCompare(String(a.lineItemsJson?.periodEnd)))[0];
        const end = balance?.lineItemsJson?.periodEnd;
        if (profile.survivalProfile || balance?.cashAndEquivalents == null || typeof end !== "string") {
          throw new ReviewError("Confirm a balance sheet with closing cash first.");
        }
        const id = randomUUID();
        const { receivablesDays, inventoryDays, payablesDays } = input;
        const schedule = {
          id, companyId, startingCash: balance.cashAndEquivalents, receivablesDays, inventoryDays, payablesDays,
          weeklyScheduleJson: input.weeks.map((week, i) => {
            const date = new Date(end);
            date.setUTCDate(date.getUTCDate() + 1 + i * 7);
            return { ...week, week: i + 1, weekStart: date.toISOString().slice(0, 10) };
          }),
        };
        db.survivalProfiles.push(schedule);
        if (!validate(verifiedProfile(db, companyId)!)) {
          throw new ReviewError("Confirm all three statements for the same period and reconcile the loan ledger first.");
        }
        db.auditLogs.push({
          id: randomUUID(), companyId, recordId: id, tableName: "survivalProfiles", fieldName: "initialSchedule",
          oldValue: null, newValue: schedule, actor: "user_edit", createdAt: new Date().toISOString(),
        });
      });
    },
    async editProfile(companyId, baseline, data) {
      await store.update(db => editCompany(db, lockedProfile(db, companyId, baseline).company, data));
    },
    async importDocument(companyId, file, result) {
      const bytes = Uint8Array.from(file.bytes);
      const digest = createHash("sha256").update(bytes).digest("hex");
      const id = randomUUID();
      const replay = await store.update(db => {
        if (!db.companies.some(c => c.id === companyId)) throw new ReviewError("Company unavailable.");
        if (db.uploadedDocuments.some(d => d.companyId === companyId && d.rawExtractedJson?.digest === digest)) {
          return "verify-original";
        }
        const document: UploadedDocument = {
          id, companyId, docType: file.format, fileName: file.fileName,
          fileUrl: "local://uploads/" + companyId + "/" + digest, createdAt: new Date().toISOString(),
          extractionStatus: "pending", rawExtractedJson: null,
        };
        stage(db, document, result, digest);
        db.uploadedDocuments.push(document);
      }, { company: companyId, digest, bytes });
      if (replay) {
        throw new ReviewError(replay === "restored"
          ? "This file is already in Data Hub. The original file was restored. Your review is unchanged."
          : "This file is already in Data Hub. Review the existing import or upload a revised file.");
      }
      return id;
    },
    async getMappingEvidence(companyId, id, version) {
      return failedDocument(await store.read(), companyId, id, version).rawExtractedJson!.evidence;
    },
    async retryMapping(companyId, id, version, result) {
      await store.update(db => {
        const document = failedDocument(db, companyId, id, version);
        stage(db, document, result, String(document.rawExtractedJson!.digest));
      });
    },
    async review(companyId, data, validate) {
      const input = reviewInput.parse(data);
      await store.update(db => {
        lockedProfile(db, companyId, input.baseline);
        applyReview(db, companyId, input);
        if (input.confirm && !validate(verifiedProfile(db, companyId)!)) {
          throw new ReviewError("Check the matching consolidated period, loan total and maturity dates. The verified profile is unchanged.");
        }
      });
    },
    async getVerifiedProfile(idOrSlug) {
      return verifiedProfile(await store.read(), idOrSlug);
    },

    async getWorkspace(idOrSlug) {
      const db = await store.read();
      const profile = verifiedProfile(db, idOrSlug);
      if (!profile) return null;
      const documents = db.uploadedDocuments.filter(d => d.companyId === profile.company.id && d.extractionStatus === "verified");
      return {
        profile,
        sources: verifiedSources(documents),
        lastConfirmation: documents.map(d => String(d.rawExtractedJson?.verifiedAt ?? "")).sort().at(-1),
        companies: db.companies.map(({ id, slug, name, isDemo }) => ({ id, slug, name, isDemo })),
        scenarios: db.scenarios
          .filter((row) => row.companyId === profile.company.id)
          .reverse()
          .map(({ id, name, createdAt, assumptionsJson }) => ({ id, name, createdAt, assumptionsJson })),
      };
    },

    async updateProjectDecision(companyId, projectId, expected, decision) {
      await store.update((db) => {
        const project = db.projects.find((row) => row.id === projectId && row.companyId === companyId && row.isVerified);
        if (!project) throw new Error("Project not found in active company");
        if (project.decision === decision) return;
        if (project.decision !== expected) throw new Error("The project decision has changed");
        db.auditLogs.push({
          id: randomUUID(), companyId, tableName: "projects", recordId: projectId,
          fieldName: "decision", oldValue: project.decision, newValue: decision,
          actor: "user_edit", createdAt: new Date().toISOString(),
        });
        project.decision = decision;
      });
    },

    async saveScenario(companyId, derive) {
      // Recompute inside the write lock so a concurrent exit cannot change available cash.
      await store.update((db) => {
        const profile = verifiedProfile(db, companyId);
        if (profile?.company.id !== companyId) throw new Error("Company not found");
        const snapshot = derive(profile);
        db.scenarios.push({
          ...snapshot, id: randomUUID(), companyId, createdAt: new Date().toISOString(),
        });
      });
    },

    async replaceDemo(fixture) {
      const seed = validateDatabase(fixture);
      const [company] = seed.companies;
      if (seed.companies.length !== 1 || !company?.isDemo) {
        throw new Error("Expected exactly one demo company");
      }
      await store.update((db) => {
        const old = db.companies.find((row) => row.slug === company.slug);
        if (old && !old.isDemo) throw new Error("Refusing to replace a non-demo company");
        if (old) removeCompany(db, old.id);

        db.companies.push(company);
        db.uploadedDocuments.push(...seed.uploadedDocuments);
        db.financialStatements.push(...seed.financialStatements);
        db.survivalProfiles.push(...seed.survivalProfiles);
        db.projects.push(...seed.projects);
        db.loans.push(...seed.loans);
        db.covenants.push(...seed.covenants);
        db.scenarios.push(...seed.scenarios);
        db.auditLogs.push(...seed.auditLogs);
      });
    },
  };
}

type Store = ReturnType<typeof createLocalStore>;
type Selection = Pick<Company, "id" | "name" | "isDemo" | "slug">;
export type PrivateRepository = Omit<CompanyRepository, "replaceDemo">;

export async function listCompanies(owner: string): Promise<Selection[]> {
  if (!owner) return [];
  if (env.DATABASE_URL) return listNeonCompanies(owner);
  const db = await createLocalStore().read();
  return db.companies.filter(c => !c.isDemo && c.userId === owner)
    .map(({ id, name, isDemo, slug }) => ({ id, name, isDemo, slug }));
}

export async function insertCompany(owner: string, input: ProfileInput) {
  if (!owner) throw new ReviewError("Sign in to create a company.");
  const id = randomUUID();
  const company: Company = {
    ...input, id, slug: "company-" + id, userId: owner, isDemo: false,
    currency: "INR", createdAt: new Date().toISOString(),
  };
  if (env.DATABASE_URL) await insertNeonCompany(company);
  else await createLocalStore().update(rows => { rows.companies.push(company); });
  return id;
}

function localScope(store: Store, owner: string, companyId: string): Store {
  function select(db: DatabaseRows) {
    const company = db.companies.find(row => row.id === companyId && !row.isDemo && row.userId === owner);
    if (!company) throw new ReviewError("Company unavailable.");
    const belongs = (row: { companyId: string }) => row.companyId === companyId;
    const loans = db.loans.filter(belongs);
    const ids = new Set(loans.map(row => row.id));
    return {
      companies: [company], loans, covenants: db.covenants.filter(row => ids.has(row.loanId)),
      projects: db.projects.filter(belongs), financialStatements: db.financialStatements.filter(belongs),
      survivalProfiles: db.survivalProfiles.filter(belongs), scenarios: db.scenarios.filter(belongs),
      uploadedDocuments: db.uploadedDocuments.filter(belongs), auditLogs: db.auditLogs.filter(belongs),
    };
  }
  return {
    async read() { return select(await store.read()); },
    update(change, original) {
      return store.update(db => {
        if (original && original.company !== companyId) throw new ReviewError("Company unavailable.");
        const scoped = select(db);
        if (change(scoped) === "verify-original") return "verify-original";
        removeCompany(db, companyId);
        for (const key of Object.keys(scoped) as (keyof DatabaseRows)[]) {
          Object.assign(db, { [key]: [...db[key], ...scoped[key]] });
        }
      }, original);
    },
  };
}

export function repositoryFor(owner: string, companyId: string): PrivateRepository {
  if (!owner || !companyId) throw new ReviewError("Company unavailable.");
  const store = env.DATABASE_URL ? createNeonStore(owner, companyId) : localScope(createLocalStore(), owner, companyId);
  const { replaceDemo: _seed, ...scoped } = createLocalRepository(store);
  void _seed;
  return scoped;
}

// The unscoped repository exists for CLI seeding and isolated local fixtures only.
const unavailable = async (): Promise<never> => { throw new Error("A scoped company is required."); };
export const repository: CompanyRepository = env.DATABASE_URL
  ? { ...createLocalRepository({ read: unavailable, update: unavailable }), replaceDemo: replaceNeonDemo }
  : createLocalRepository();
