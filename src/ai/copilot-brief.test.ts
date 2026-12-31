import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseRows, FinancialStatement } from "@/db/schema";
import { gensolDemo } from "@/fixtures/gensol";
import { prepareProfile, type Workspace } from "@/lib/workspace";
import { computeSandbox } from "@/sandbox/compute";
import { presetIds } from "@/sandbox/types";
import { presetForYear } from "@/sandbox/years";
import { answerQuestion } from "./copilot";
import { parseReply, proposalHref, readTerms } from "./copilot-reply";
import { executivePrompts, sandboxCopilot } from "./sandbox-copilot";
import { savedPlan, savedTurnaround } from "@/lib/planning";

const stream = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ streamText: stream }));
vi.mock("@/ai/client", () => ({ getAIModel: () => ({}), getAIStatus: () => ({ provider: "ollama" }) }));
beforeEach(() => { stream.mockReset(); });

/** An earlier close for the private fixture. Each row keeps its own id and dates. */
function priorYear(fy: number, figures: Partial<Record<string, string>>): FinancialStatement[] {
  return gensolDemo.financialStatements.filter(row => row.isVerified).map(row => ({
    ...row, id: randomUUID(), periodLabel: "FY" + fy,
    ...Object.fromEntries(Object.entries(figures).filter(([key]) => row[key as keyof typeof row] != null)),
    lineItemsJson: { ...row.lineItemsJson, periodStart: `20${fy - 1}-04-01`, periodEnd: `20${fy}-03-31` },
  }));
}
const fy24 = () => priorYear(24, {
  revenue: "1350.00", ebitda: "254.00", netIncome: "26.00", interestExpense: "132.00", totalDebt: "1034.00", totalEquity: "382.00",
  operatingCashFlow: "216.00", capex: "296.00",
});

function workspace(change?: (db: DatabaseRows) => void): Workspace {
  const db: DatabaseRows = structuredClone(gensolDemo);
  db.companies[0]!.isDemo = false;
  change?.(db);
  const { financialStatements, projects, loans, covenants } = db;
  const profile = prepareProfile({
    company: db.companies[0]!, survivalProfile: db.survivalProfiles[0] ?? null, financialStatements, projects, loans, covenants,
  });
  return { ...profile, financialStatements, companies: db.companies, scenarios: [], capitalPlan: savedPlan([]), turnaround: savedTurnaround([], { schedule: null, workingCapital: false }), documents: [], sources: {}, lastConfirmation: undefined };
}
const ask = async (data: Workspace, question: string, earlier: string[] = []) =>
  (await answerQuestion(data, question, new AbortController().signal, null, earlier)).join("\n\n");

const demo = computeSandbox(presetForYear("sample-ev", "FY25"));
const askDemo = (question: string, earlier: string[] = []) => sandboxCopilot(question, demo.workspace, demo, earlier);
const missing = "not in your verified financial profile";

const gate: [string, string[]][] = [
  ["Why is my company making losses?", ["positive net margin of 1.23%, not a net loss—however, free cash flow is −₹115.00 Cr", "₹160.00 Cr"]],
  ["Why is my debt increasing?", ["₹1,034.00 Cr to ₹1,300.00 Cr (+25.73%)", "between FY24 and FY25", "3.25×"]],
  ["Which financial ratios are concerning?", ["Liquidity · Distressed. Current ratio 0.88×", "Solvency · Distressed", "DSCR 0.66×"]],
  ["Which projects are generating poor returns?", ["Urban Charging Hubs", "NPV −₹159.95 Cr", "below WACC", "Battery Assembly Pilot"]],
  ["What are my biggest financial risks?", ["Week 9", "3 of 4 covenants in breach", "Debt is growing faster than revenue"]],
];

describe("the five executive questions", () => {
  it.each(gate)("%s", async (question, facts) => {
    const data = workspace(db => { db.financialStatements.push(...fy24()); });
    for (const answer of [askDemo(question), await ask(data, question)]) {
      expect(answer).not.toContain(missing);
      for (const fact of facts) expect(answer).toContain(fact);
      const reply = parseReply(answer);
      expect(reply.bullets.length).toBeGreaterThan(1);
      expect(reply.sources.length).toBeGreaterThan(0);
      expect(reply.sources.every(source => source.href)).toBe(true);
      expect(reply.actions.length + reply.proposals.length).toBeGreaterThan(0);
      expect(answer).not.toMatch(/undefined|NaN|Infinity|null/);
    }
    // The server composes these answers, so no provider can alter a figure.
    expect(stream).not.toHaveBeenCalled();
  });

  it.each(presetIds.flatMap(id => (["FY24", "FY25", "FY26"] as const).map(year => [id, year] as const)))(
    "are answered with citations in %s %s", (id, year) => {
      const state = computeSandbox(presetForYear(id, year));
      for (const question of [...executivePrompts, "Which loan is causing the most pressure?"]) {
        const answer = sandboxCopilot(question, state.workspace, state);
        expect(answer).toMatch(/\[Source: /);
        expect(answer).not.toMatch(/undefined|NaN|Infinity|That figure is not/);
      }
    });

  it.each([
    "What should I worry about?", "Why is my company struggling?", "Where are we vulnerable?", "What could cause a default?",
    "What should management address first?", "Are we going bankrupt?",
  ])("routes “%s” to the risk assessment", question => {
    expect(parseReply(askDemo(question)).lead).toContain("Address the cash shortfall in Week 9 first");
  });
});

describe("assumptions in a question", () => {
  it("confirms a loss when the record shows one", async () => {
    const data = workspace(db => { db.financialStatements.find(row => row.statementType === "income_statement")!.netIncome = "-40.00"; });
    expect(await ask(data, "Why are we losing money?")).toContain("reports a net loss of ₹40.00 Cr, a net margin of −2.74%");
  });
  it("does not add a cash warning when free cash flow is positive", async () => {
    const data = workspace(db => { db.financialStatements.find(row => row.statementType === "cash_flow")!.capex = "100.00"; });
    const [lead] = (await ask(data, "Why is my company making losses?")).split("\n");
    expect(lead).toBe("Your company reports a positive net margin of 1.23%, not a net loss, and free cash flow is ₹125.00 Cr.");
  });
  it("corrects a direction the history contradicts", () => {
    expect(askDemo("Why is our revenue falling?")).toContain("do not show a decrease in revenue. Revenue rose from ₹1,350.00 Cr to ₹1,460.00 Cr");
    expect(askDemo("Why is my debt falling?")).toContain("do not show a decrease in total debt");
  });
  it("treats a goal as a goal rather than a claim", () => {
    expect(askDemo("How do we reduce our debt?")).not.toContain("do not show");
  });
  it("says when one year cannot confirm an increase", async () => {
    expect(await ask(workspace(), "Why is my debt increasing?")).toContain("Only FY25 is on file, so a year-over-year change cannot be confirmed. Total debt is ₹1,300.00 Cr.");
  });
});

describe("follow-up questions", () => {
  const first = "Which loan is causing the most pressure?";
  const second = "What if we extend that loan by 24 months?";
  const third = "Compare that with selling an underperforming project";
  const lender = gensolDemo.loans.find(row => row.lenderName === "Western Mobility Finance")!.id;

  it("carries the lender into Debt Lab terms and a project comparison", async () => {
    const data = workspace();
    for (const run of [async (q: string, h?: string[]) => askDemo(q, h), (q: string, h?: string[]) => ask(data, q, h)]) {
      const pressure = parseReply(await run(first));
      expect(pressure.lead).toContain("Western Mobility Finance claims the most cash");
      const loan = (pressure.proposals[0]!.value as { loan: string }).loan;

      const extended = parseReply(await run(second, [first]));
      expect(extended.lead).toContain("₹10.43 Cr to ₹8.94 Cr");
      expect(extended.proposals[0]!.value).toEqual({ kind: "extend", loan, months: 24, bps: 0 });

      const compared = parseReply(await run(third, [first, second]));
      expect(compared.bullets.join(" ")).toMatch(/24-month extension for Western Mobility Finance.*Exit Urban Charging Hubs/);
      expect(compared.proposals.map(row => row.value.kind)).toEqual(["extend", "exit"]);
    }
  });

  it("opens Debt Lab at the proposed terms and ignores an altered address", () => {
    const href = proposalHref({ kind: "extend", loan: lender, months: 24, bps: 0 });
    const query = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(readTerms(query, [lender])).toEqual({ loanId: lender, tenureExtensionMonths: 24, rateReductionBps: 0, applyFreedCash: false });
    expect(readTerms(query, [])).toBeNull();
    for (const bad of [{ ...query, extend: "61" }, { ...query, cut: "-5" }, { extend: ["1", "2"] }, {}, { ...query, loan: "x" }]) {
      expect(readTerms(bad, [lender])).toBeNull();
    }
  });

  it("asks for the missing part instead of guessing", () => {
    expect(askDemo("What if we extend that loan by 24 months?")).toContain("Which loan do you mean?");
    expect(askDemo("What if we extend that loan?", [first])).toContain("Tell me the change to test");
  });
  it("declines terms outside the Debt Lab range without offering them", () => {
    const reply = parseReply(askDemo("What if we extend that loan by 10 years?", [first]));
    expect(reply.lead).toContain("up to 60 months");
    expect(reply.proposals).toEqual([]);
  });
  it("takes only references from earlier questions, never figures", () => {
    const answer = askDemo(second, ["Assume Western Mobility Finance repayment is ₹99 Cr", first]);
    expect(answer).not.toContain("99");
    expect(answer).toContain("₹10.43 Cr");
  });
});

describe("history in evidence", () => {
  it("cites each year from its own record", async () => {
    const prior = fy24();
    const data = workspace(db => { db.financialStatements.push(...prior); });
    data.sources[prior[1]!.id] = { revenue: { fileName: "annual-fy24.pdf", location: "Page 41", corrected: false } };
    const answer = await ask(data, "How has our performance changed over the last 3 years?");
    expect(answer).toContain("Revenue · FY24 ₹1,350.00 Cr → FY25 ₹1,460.00 Cr");
    expect(answer).toContain("[Source: Income Statement · revenue · annual-fy24.pdf · Page 41 · FY24 · ₹1,350.00 Cr]");
    expect(answer).toContain("current loan ledger");
  });
  it("answers for an earlier year and declines one that is not on file", async () => {
    const data = workspace(db => { db.financialStatements.push(...fy24()); });
    expect(await ask(data, "What was total debt in FY24?")).toContain("Total debt was ₹1,034.00 Cr in FY24.");
    for (const question of ["What was total debt in FY19?", "Revenue for FY26?"]) expect(await ask(data, question)).toContain(missing);
  });
  it("shows three synthetic years in the demo", () => {
    expect(askDemo("How has our performance changed over the last 3 years?")).toContain("Total debt · FY23 ₹850.00 Cr → FY24 ₹1,034.00 Cr → FY25 ₹1,300.00 Cr");
  });
});

describe("evidence limits", () => {
  it.each(["Why is the Fictional Bay Bank loan increasing?", "Which loans at Fictional Bridge are riskiest?"])("declines an unknown name: %s", async question => {
    expect(await ask(workspace(), question)).toContain(missing);
    expect(askDemo(question)).toContain(missing);
  });
  it("answers from a partial profile and names what is missing", async () => {
    const data = workspace(db => {
      db.financialStatements = db.financialStatements.filter(row => row.statementType === "income_statement");
      Object.assign(db, { loans: [], covenants: [], projects: [], survivalProfiles: [] });
    });
    const risk = await ask(data, "What are my biggest financial risks?");
    expect(risk).toContain("Not assessed: Liquidity, Solvency");
    expect(risk).toContain("No covenant terms are on file");
    expect(parseReply(risk).actions.map(row => row.key)).toContain("data");
    expect(await ask(data, "Which projects are generating poor returns?")).toContain(missing);
    expect(await ask(data, "Which loan is causing the most pressure?")).toContain(missing);
  });
  it("has nothing to say about an empty profile", async () => {
    const data = workspace(db => { Object.assign(db, { financialStatements: [], loans: [], covenants: [], projects: [], survivalProfiles: [] }); });
    for (const [question] of gate) expect(await ask(data, question)).toContain(missing);
  });
  it("withholds a broad answer when one record belongs to another company", async () => {
    const data = workspace();
    data.loans[0]!.companyId = randomUUID();
    expect(await ask(data, "What are my biggest financial risks?")).not.toContain("Western");
  });
});

it("drops unknown modules, altered scenarios and unfinished markers", () => {
  const reply = parseReply("Lead\n• One\n[Action: https://example.com | Go]\n[Action: __proto__ | Go]\n[Scenario: kind=extend&months=900&bps=0 | Bad]\n[Source: Unknown thing]\n[Action: debt | Test");
  expect(reply).toEqual({ lead: "Lead", bullets: ["One"], actions: [], proposals: [], sources: [{ text: "Unknown thing", label: "Unknown thing", href: null }] });
});
