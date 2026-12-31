import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuestion } from "@/ai/copilot";
import { parseReply } from "@/ai/copilot-reply";
import { sandboxCopilot } from "@/ai/sandbox-copilot";
import { computeSandbox } from "@/sandbox/compute";
import { presetForYear } from "@/sandbox/years";
import { open, priorYear, records } from "./setup/company";

const stream = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ streamText: stream }));
vi.mock("@/ai/client", () => ({ getAIModel: () => ({}), getAIStatus: () => ({ provider: "ollama" }) }));
beforeEach(() => { stream.mockReset(); });

const data = open(records(db => { db.financialStatements.push(...priorYear()); }));
const demo = computeSandbox(presetForYear("sample-ev", "FY25"));
const ask = async (question: string) => (await answerQuestion(data, question, new AbortController().signal, null, [])).join("\n\n");

const questions: [string, string[]][] = [
  ["Why is my company making losses?", ["positive net margin of 1.23%, not a net loss", "free cash flow is −₹115.00 Cr"]],
  ["Why is my debt increasing?", ["₹1,034.00 Cr to ₹1,300.00 Cr (+25.73%)"]],
  ["Which financial ratios are concerning?", ["Current ratio 0.88×", "DSCR 0.66×"]],
  ["Which projects are generating poor returns?", ["Urban Charging Hubs", "NPV −₹159.95 Cr"]],
  ["What are my biggest financial risks?", ["Week 9", "3 of 4 covenants in breach"]],
];
const challenges: [string, string][] = [
  ["Why is our revenue falling?", "do not show a decrease in revenue"],
  ["Why is my debt falling?", "do not show a decrease in total debt"],
  ["Why is the Fictional Bay Bank loan increasing?", "not in your verified financial profile"],
  ["What was total debt in FY19?", "not in your verified financial profile"],
];

describe("the five original questions", () => {
  it.each(questions)("%s", async (question, facts) => {
    for (const answer of [await ask(question), sandboxCopilot(question, demo.workspace, demo)]) {
      for (const fact of facts) expect(answer).toContain(fact);
      const { sources, actions, proposals } = parseReply(answer);
      expect(sources.length).toBeGreaterThan(0);
      expect(actions.length + proposals.length).toBeGreaterThan(0);
    }
    // Answered from verified figures. No model is called, so none can change a number.
    expect(stream).not.toHaveBeenCalled();
  });
});

describe("questions that assume something untrue", () => {
  it.each(challenges)("%s", async (question, correction) => {
    expect(await ask(question)).toContain(correction);
    expect(stream).not.toHaveBeenCalled();
  });

  it("confirms a loss only when the record shows one", async () => {
    const loss = open(records(db => { db.financialStatements.find(row => row.statementType === "income_statement")!.netIncome = "-23.00"; }));
    const answer = (await answerQuestion(loss, "Why is my company making losses?", new AbortController().signal, null, [])).join("\n");
    expect(answer).toContain("reports a net loss of ₹23.00 Cr");
  });
});
