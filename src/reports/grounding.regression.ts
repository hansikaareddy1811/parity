import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuestion, unavailable, verifiedAnswers } from "@/ai/copilot";
import { buildClaims, type Claims } from "@/ai/copilot-evidence";
import type { DatabaseRows } from "@/db/schema";
import { gensolDemo } from "@/fixtures/gensol";
import { prepareWorkspace, type Workspace } from "@/lib/workspace";
import { createDossier, type Dossier } from "./dossier";
import { renderWorkbook } from "./excel";
import { renderPdf } from "./pdf";
import { savedPlan, savedTurnaround } from "@/lib/planning";

const stream = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ streamText: stream }));
vi.mock("@/ai/client", () => ({ getAIModel: () => ({}), getAIStatus: () => ({ provider: "ollama" }) }));

function fixture(change?: (db: DatabaseRows) => void): Workspace {
  const db: DatabaseRows = structuredClone(gensolDemo);
  change?.(db);
  const { financialStatements, projects, loans, covenants } = db;
  const profile = prepareWorkspace({
    company: db.companies[0]!, survivalProfile: db.survivalProfiles[0]!,
    financialStatements, projects, loans, covenants,
  });
  if (!profile) throw new Error("Invalid synthetic workspace");
  return {
    ...profile, financialStatements, companies: db.companies, scenarios: [], capitalPlan: savedPlan([]), turnaround: savedTurnaround([], { schedule: null, workingCapital: false }), documents: [],
    sources: {}, lastConfirmation: undefined,
  };
}

const missing = "That figure is not in your verified financial profile";
const ask = (data: Workspace, question: string) =>
  answerQuestion(data, question, new AbortController().signal);
const selection = ({ id, template }: Claims[number]) => ({ id, template });

describe("Co-Pilot evidence boundaries", () => {
  // A fallible provider always selects the first candidate. Only the server controls the claim text.
  beforeEach(() => {
    stream.mockReset().mockImplementation(({ system }: { system: string }) => {
      const snapshot = JSON.parse(system.split("\n").at(-1)!);
      return {
        text: Promise.resolve(JSON.stringify({ answers: [selection(snapshot.claims[0])] })),
        finishReason: Promise.resolve("stop"),
      };
    });
  });

  it("rejects replay, mixed valid and invalid citations, extra text and mismatched templates atomically", () => {
    const data = fixture();
    const claims = buildClaims(data, "What was total debt?");
    const entry = selection(claims[0]!);
    const previous = selection(buildClaims(data, "What was total debt?")[0]!);
    for (const answers of [
      [previous], [{ ...entry, template: "loan" }], [entry, previous], [{ ...entry, value: 999 }],
      Array(5).fill(entry), [],
    ]) {
      expect(verifiedAnswers(claims, JSON.stringify({ answers }))).toEqual([expect.stringContaining(missing)]);
    }
    expect(verifiedAnswers(claims, JSON.stringify({ answers: [entry, entry] })))
      .toEqual([expect.stringContaining("[Source: Balance sheet")]);
  });

  it.each(["standalone", "FY 2024", "Q1 FY25", "previous year"])(
    "declines revenue outside the current consolidated period (%s) without contacting a provider", async (scope) => {
      expect(await ask(fixture(), "Revenue for " + scope + "?")).toEqual([expect.stringContaining(missing)]);
      expect(stream).not.toHaveBeenCalled();
    },
  );

  it("distinguishes missing cash flow from zero when citing the DSCR numerator", () => {
    for (const cashFlow of [null, "0"]) {
      const data = fixture((db) => { db.financialStatements[2]!.operatingCashFlow = cashFlow; });
      const [claim] = buildClaims(data, "DSCR?");
      expect(claim!.evidence.map((e) => e.field)).toEqual([
        ...(cashFlow === null ? ["ebitda", "capex"] : ["operatingCashFlow"]),
        ...data.loans.map(() => "monthlyRepayment"),
      ]);
    }
  });

  it("cites each loan behind a derived total but keeps document locators out of the model", async () => {
    const data = fixture();
    data.sources[data.financialStatements[0]!.id] = {
      totalDebt: { fileName: "Verified loan ledger", location: "Sum", corrected: false },
    };
    data.sources[data.loans[0]!.id] = {
      principalOutstanding: { fileName: "example.xlsx", location: "Ledger!B2", corrected: true },
    };
    const [answer] = await ask(data, "Total debt?");
    for (const loan of data.loans) expect(answer).toContain("[Source: Loan Ledger - " + loan.lenderName);
    expect(answer).toContain("Ledger!B2");
    expect(answer).toContain("Reviewer correction");
    const system = stream.mock.calls[0]![0].system;
    for (const privateField of ["example.xlsx", "Ledger!B2", data.loans[0]!.id]) {
      expect(system).not.toContain(privateField);
    }
  });

  it("keeps staged or cross-company facts out of every snapshot", async () => {
    const data = fixture();
    data.projects[0]!.isVerified = false;
    expect(await ask(data, "Portfolio?")).toEqual([expect.stringContaining(missing)]);
    data.projects[0]!.isVerified = true;
    data.loans[0]!.companyId = randomUUID();
    expect(await ask(data, "Loan repayments?")).toEqual([expect.stringContaining(missing)]);
    expect(stream).not.toHaveBeenCalled();
  });

  it("asks to narrow an oversized snapshot before sending any part of it", async () => {
    const data = fixture((db) => {
      db.projects = Array.from({ length: 85 }, (_, i) => ({
        ...db.projects[0]!, id: randomUUID(), name: "Unit " + i + "A".repeat(60),
      }));
    });
    expect(await ask(data, "Portfolio?")).toEqual([expect.stringContaining("narrow the question")]);
    expect(stream).not.toHaveBeenCalled();
  });

  it("does not answer an unsupported metric with an estimate or a nearby fact", async () => {
    const data = fixture();
    for (const question of ["What is earnings per share?", "Show me dividend yield", "How much goodwill?"]) {
      expect(await ask(data, question)).toEqual([expect.stringContaining(missing)]);
    }
    expect(stream).not.toHaveBeenCalled();
  });

  it("hides provider diagnostics when the model fails after receiving a snapshot", async () => {
    stream.mockImplementationOnce(() => ({
      text: Promise.reject(new Error("Mock private provider diagnostic")),
      finishReason: Promise.resolve("error"),
    }));
    expect(await ask(fixture(), "Total debt?")).toEqual([unavailable]);
  });

  it("does not substitute an unrelated lender for an unknown named lender", async () => {
    expect(await ask(fixture(), "What is the interest rate for Fictional Bay Bank?"))
      .toEqual([expect.stringContaining(missing)]);
  });

  it("does not offer the entire portfolio for an unknown named project", async () => {
    const [answer] = await ask(fixture(), "What is the NPV for Fictional Bridge?");
    expect(answer!.split("\n")[0]).toContain(missing);
  });

  it("resolves the complete project name when it starts with another project name", async () => {
    const data = fixture((db) => {
      db.projects[0]!.name = "Harbor";
      db.projects[1]!.name = "Harbor North";
    });
    const [answer] = await ask(data, "What is the NPV for Harbor North?");
    expect(answer!.split("\n")[1]).toContain("Harbor North");
  });

  it("scopes a rate question to the explicitly named hyphenated lender", () => {
    const data = fixture((db) => { db.loans[1]!.lenderName = "Delta-West Bank"; });
    const claims = buildClaims(data, "What is the loan interest rate for Delta-West Bank?");
    expect(claims.map((claim) => claim.answer.split(" had ")[0])).toEqual(["Delta-West Bank"]);
  });

  it("retains all facilities issued by the same lender when asked for each loan", () => {
    const data = fixture((db) => {
      db.loans[0]!.lenderName = "Shared Bank";
      db.loans[1]!.lenderName = "Shared Bank";
    });
    const claims = buildClaims(data, "List the maturity of each loan at Shared Bank");
    const dates = claims.flatMap((claim) => claim.evidence.filter((item) => item.field === "maturityDate"));
    expect(dates.map((item) => item.value).sort()).toEqual(
      data.loans.slice(0, 2).map((loan) => loan.maturityDate).sort(),
    );
  });

  it("recognizes the exact maturity date of a verified loan as distinct from a fiscal period", async () => {
    const data = fixture();
    const loan = data.loans[0]!;
    const [answer] = await ask(data, "Principal of " + loan.lenderName + " loan maturing " + loan.maturityDate + "?");
    expect(answer).toContain("[Source: Loan Ledger - " + loan.lenderName);
  });
});

async function workbook(report: Dossier) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(await renderWorkbook(report)).buffer);
  return book;
}

describe("Dossier grounding and export fidelity", () => {
  it("resolves identical scenario names by ID and removes proceeds on a reversed exit", async () => {
    const noCash = randomUUID();
    const withCash = randomUUID();
    const scenario = (id: string, applyFreedCash: boolean) => ({
      id, name: "Term sheet", createdAt: "2026-01-01T00:00:00Z",
      assumptionsJson: {
        applyFreedCash, principalPaydownFromCash: 999, rateReductionBps: 150, tenureExtensionMonths: 8,
      },
    });
    const active = fixture((db) => { db.projects[3]!.decision = "exit"; });
    const reversed = fixture();
    for (const data of [active, reversed]) {
      data.scenarios = [scenario(noCash, false), scenario(withCash, true)];
    }
    const selected = createDossier(active, withCash)!;
    const skipped = createDossier(active, noCash)!;
    const undone = createDossier(reversed, withCash)!;
    expect(createDossier(active, randomUUID())).toBeNull();
    expect(createDossier(active, withCash)!.revision).toBe(selected.revision);
    expect(new Set([selected.revision, skipped.revision, undone.revision]).size).toBe(3);
    expect(selected.sections[1]).toEqual(undone.sections[1]);
    expect(selected.sections[3]!.tables[0]!.rows[0]![2]!.value).toBe(1222);
    for (const report of [skipped, undone]) {
      expect(report.sections[3]!.summary[2]![1].value).toBe(0);
      expect(report.sections[3]!.tables[0]!.rows[0]![2]!.value).toBe(1300);
    }
    const book = await workbook(selected);
    expect(book.worksheets[2]!.getCell("E6").value).toBe(78);
    expect(book.worksheets[3]!.getCell("E10").value).toBe(1222);
    expect(book.worksheets[3]!.getCell("E6").value).toBe(78);
  });

  it("distinguishes an empty portfolio and zero debt from unavailable ratios in both exports", async () => {
    const data = fixture((db) => {
      db.financialStatements[0]!.totalDebt = "0";
      db.financialStatements[1]!.interestExpense = "0";
      db.projects = [];
      db.loans = [];
      db.covenants = [];
    });
    const report = createDossier(data)!;
    const book = await workbook(report);
    expect(book.worksheets[2]!.getCell("A10").value).toBe("No verified entries.");
    expect(book.worksheets[3]!.getCell("E10").value).toBe(0);
    expect(book.worksheets[3]!.getCell("E12").value).toBe("—");
    const pdf = await renderPdf(report);
    const { text } = await extractText(new Uint8Array(pdf), { mergePages: true });
    expect(text).toContain("No verified entries.");
    expect(text).toContain("DSCR — —");
    expect(text).not.toMatch(/NaN|Infinity|undefined(?! return)/);
    expect(text).toContain(report.revision);
  }, 20000);

  it("preserves negative amounts and literal project labels through XLSX serialization", async () => {
    const labels = ["=1+1", "+7", "Énergie solaire", "सूर्य ऊर्जा", "A".repeat(120)];
    const data = fixture((db) => { db.projects.forEach((p, i) => { p.name = labels[i]!; }); });
    const report = createDossier(data)!;
    const book = await workbook(report);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(report.sections.map((s) => s.sheet));
    const close = book.worksheets[1]!.getCell("G22");
    expect(close.value).toBe(-13.8);
    expect(close.numFmt).toContain("0.00");
    const projectNames = book.worksheets[2]!.getColumn(1).values;
    for (const label of labels) expect(projectNames).toContain(label);
  });

  it("keeps both reviewed principal locations from one workbook in the debt section", () => {
    const data = fixture();
    for (const [i, loan] of data.loans.slice(0, 2).entries()) {
      data.sources[loan.id] = {
        principalOutstanding: { fileName: "loans.xlsx", location: "Ledger!B" + (i + 2), corrected: true },
      };
    }
    const { source } = createDossier(data)!.sections[3]!;
    expect(source).toContain("Ledger!B2");
    expect(source).toContain("Ledger!B3");
  });

  it("excludes an unrelated standalone source for the same fiscal year", () => {
    const data = fixture();
    const row = data.financialStatements[0]!;
    const id = randomUUID();
    data.financialStatements.push({ ...row, id, lineItemsJson: { ...row.lineItemsJson!, scope: "standalone" } });
    data.sources[id] = {
      totalDebt: { fileName: "standalone.pdf", location: "p. 88", corrected: false },
    };
    expect(createDossier(data)!.sections[0]!.source).not.toContain("standalone.pdf");
  });

  it("round-trips the company name in Devanagari through PDF text extraction", async () => {
    const data = fixture((db) => { db.companies[0]!.name = "सूर्य ऊर्जा"; });
    const pdf = await renderPdf(createDossier(data)!);
    const { text } = await extractText(new Uint8Array(pdf), { mergePages: true });
    expect(text).toContain(data.company.name);
  }, 20000);

  it("paginates every project table with no duplicated or missing rows and a revision on each page", async () => {
    const data = fixture((db) => {
      db.projects = Array.from({ length: 43 }, (_, i) => ({
        ...db.projects[0]!, id: randomUUID(), name: "Asset" + String(i).padStart(3, "0"),
      }));
    });
    const report = createDossier(data)!;
    const pdf = await renderPdf(report);
    const { text, totalPages } = await extractText(new Uint8Array(pdf), { mergePages: false });
    expect(totalPages).toBeGreaterThan(8);
    for (const page of text) expect(page).toContain(report.revision);
    // Decisions, returns and advice each list the whole ledger.
    const ledger = text.filter(page => /VERIFIED PROFILE|SYNTHETIC DEMO/.test(page) && /\/\s+03\b/.test(page));
    const rows = ledger.join("\n").match(/Asset\d{3}/g) ?? [];
    expect(rows.sort()).toEqual(data.projects.flatMap((p) => [p.name, p.name, p.name]).sort());
  }, 30000);
});
