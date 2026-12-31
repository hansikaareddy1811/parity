import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/copilot/route";
import { gensolDemo } from "@/fixtures/gensol";
import { getActiveCompanyData, prepareWorkspace, type Workspace } from "@/lib/workspace";
import { checkAIConnection, getAIModel } from "./client";
import { verifiedAnswers } from "./copilot";
import { buildClaims } from "./copilot-evidence";
import { savedPlan, savedTurnaround } from "@/lib/planning";

vi.mock("@/lib/session", () => ({ getViewer: async () => ({ id: "tester", email: "test@example.invalid" }) }));
vi.mock("@/lib/workspace", async (load) => ({
  ...await load<typeof import("@/lib/workspace")>(), getActiveCompanyData: vi.fn(),
}));

const mockFetch = vi.fn<typeof fetch>();
const company = gensolDemo.companies[0]!;
const configuredModel = "test-model";
let workspace: Workspace;

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AI_PROVIDER", "ollama");
  vi.stubEnv("AI_BASE_URL", "");
  vi.stubEnv("AI_MODEL", configuredModel);
  vi.stubEnv("AI_API_KEY", "");
  vi.stubGlobal("fetch", mockFetch);
  const data = structuredClone(gensolDemo);
  const profile = {
    company, survivalProfile: data.survivalProfiles[0]!, projects: data.projects,
    loans: data.loans, covenants: data.covenants, financialStatements: data.financialStatements,
  };
  workspace = {
    ...prepareWorkspace(profile)!, companies: [company], scenarios: [], capitalPlan: savedPlan([]), turnaround: savedTurnaround([], { schedule: null, workingCapital: false }), documents: [], sources: {},
    financialStatements: data.financialStatements, lastConfirmation: undefined,
  };
  vi.mocked(getActiveCompanyData).mockResolvedValue(workspace);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function send(question: string, overrides: Record<string, unknown> = {}) {
  return POST(new Request("http://localhost/api/copilot", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, companyId: company.id, provider: "ollama", ...overrides }),
  }));
}

it.each([
  ["ollama", "http://localhost:11434/v1", ""],
  ["groq", "https://api.groq.com/openai/v1", "secret"],
  ["openrouter", "https://openrouter.ai/api/v1", "secret"],
])("checks %s on the selected endpoint without transmitting records", async (provider, endpoint, key) => {
  vi.stubEnv("AI_PROVIDER", provider);
  vi.stubEnv("AI_API_KEY", key);
  mockFetch.mockResolvedValue(Response.json({ data: [{ id: configuredModel }] }));
  const model = getAIModel();
  expect(model.modelId).toBe(configuredModel);
  expect(model.provider).toContain(provider);
  const status = await (await GET()).json();
  expect(status).toEqual({ ok: true, provider, message: expect.any(String) });
  expect(mockFetch).toHaveBeenCalledWith(endpoint + "/models", expect.objectContaining({
    headers: { Authorization: "Bearer " + (key || "ollama") }, redirect: "error",
  }));
  expect(mockFetch.mock.calls[0]?.[1]?.body).toBeUndefined();
});

it("rejects missing keys and stale provider endpoints before any network request", async () => {
  for (const provider of ["groq", "openrouter"]) {
    vi.stubEnv("AI_PROVIDER", provider);
    expect((await checkAIConnection()).message).toContain("AI_API_KEY");
    expect(() => getAIModel()).toThrow("AI_API_KEY");
  }
  vi.stubEnv("AI_PROVIDER", "ollama");
  vi.stubEnv("AI_BASE_URL", "https://api.groq.com/openai/v1");
  expect((await checkAIConnection()).ok).toBe(false);
  expect(() => getAIModel()).toThrow("AI_BASE_URL");
  expect(mockFetch).not.toHaveBeenCalled();
});

it("stays on Ollama after a timeout and reports missing models safely", async () => {
  mockFetch.mockRejectedValueOnce(new DOMException("Private provider details", "TimeoutError"));
  expect(await checkAIConnection()).toMatchObject({ ok: false, message: expect.stringContaining("Start Ollama") });
  expect(mockFetch).toHaveBeenCalledTimes(1);
  mockFetch.mockResolvedValueOnce(Response.json({ data: [] }));
  expect((await checkAIConnection()).message).toContain("Pull");
});

it("cites exact verified operands including human corrections and excludes unrelated and cross-company IDs", () => {
  const row = workspace.financialStatements.find((r) => r.statementType === "balance_sheet")!;
  workspace.sources[row.id] = { currentAssets: { fileName: "review.pdf", location: "p. 2 line 17", corrected: true } };
  const claims = buildClaims(workspace, "What is our current ratio?");
  const { id, template } = claims[0]!;
  const result = verifiedAnswers(claims, JSON.stringify({ answers: [{ id, template }] }))[0]!;
  expect(result).toContain("0.88×");
  expect(result).toContain("review.pdf · p. 2 line 17 · Reviewer correction");
  expect(result).toContain("current liabilities");
  const unrelated = buildClaims(workspace, "What is our DSCR?")[0]!;
  for (const invalid of [{ id: unrelated.id, template }, { id: company.id, template }, { id, template: "loan" },
    { id, template, answer: "Fake amount" }]) {
    expect(verifiedAnswers(claims, JSON.stringify({ answers: [invalid] }))[0]).toContain("That figure is not");
  }
  row.isVerified = false;
  expect(buildClaims(workspace, "Current ratio")).toEqual([]);
});

it("answers the four drawer prompts and distinguishes actuals from projections", () => {
  expect(buildClaims(workspace, "What drives my distress grade?")[0]?.answer).toContain("grade F");
  expect(buildClaims(workspace, "When will we run out of cash?")[0]?.answer).toContain("shortfall in week 9");
  expect(buildClaims(workspace, "Which projects should I review?")[0]?.answer).toContain("Urban Charging Hubs");
  expect(buildClaims(workspace, "Which loan covenants are breached?")[0]?.answer).toContain("breach");
});

it("rejects unsupported names before inference, including partial matches and mixed comparisons", async () => {
  for (const question of [
    "What is the NPV of Fictional Bridge?", "Interest rate for fictional bay bank",
    "Western Mobility Finance East loan?", "NPV for Solar EPC Core and Missing Bridge?",
    "Compare Western Mobility Finance and Imaginary Bank loan covenants",
    "What is the IRR of Solar EPC CorePlus?",
  ]) {
    expect(await (await send(question)).text()).toContain("That figure is not in your verified financial profile");
  }
  expect(mockFetch).not.toHaveBeenCalled();
});

it("matches full normalized names, including multiple named projects, without selecting the rest", () => {
  const [first, second] = workspace.projects;
  first!.name = "Méridien";
  second!.name = "Méridien-North";
  for (const row of workspace.portfolio.projects) {
    row.name = workspace.projects.find((p) => p.id === row.id)!.name;
  }
  const one = buildClaims(workspace, "NPV of ME\u0301RIDIEN – NORTH?")[0]!;
  expect(one.answer).toContain("Méridien-North");
  expect(one.answer).not.toContain("Méridien ·");
  const both = buildClaims(workspace, "Compare the NPV of Méridien-North and Méridien")[0]!;
  expect(both.answer).toContain("Méridien-North");
  expect(both.answer).toContain("Méridien ·");
  expect(both.answer).not.toContain(workspace.projects[2]!.name);
});

it("applies maturity filters within the named lender and keeps fiscal-period checks independent", () => {
  const [first, second, other] = workspace.loans;
  first!.lenderName = second!.lenderName = "East-West Bank";
  const question = "Principal of East_West Bank loan maturing on ";
  const selected = buildClaims(workspace, question + second!.maturityDate + " in FY25");
  expect(selected).toHaveLength(1);
  expect(selected[0]!.answer).toContain(second!.maturityDate);
  expect(buildClaims(workspace, question + other!.maturityDate)).toEqual([]);
  expect(buildClaims(workspace, question + "2032-02-30")).toEqual([]);
  expect(buildClaims(workspace, question + second!.maturityDate + " in FY24")).toEqual([]);
  expect(buildClaims(workspace, "Revenue in 2032?")).toEqual([]);
  expect(buildClaims(workspace, "Loans in 2032?")).toEqual([]);
  const covenants = buildClaims(workspace, "Which covenants are breached at East-West Bank?")[0]!;
  expect(covenants.answer).toContain("East-West Bank");
  expect(covenants.answer).not.toContain(other!.lenderName);
});

it("retains ordinary whole-ledger prompts", () => {
  for (const question of [
    "Show the interest rate for each lender", "List all loan maturities", "Show all loans for FY25",
    "Give me a breakdown of my loans by interest rate",
  ]) {
    expect(buildClaims(workspace, question)).toHaveLength(workspace.loans.length);
  }
  for (const question of [
    "Which projects have negative NPV?", "What are the exit proceeds for our portfolio?",
    "Which projects need urgent attention?",
  ]) {
    const [claim] = buildClaims(workspace, question);
    for (const project of workspace.projects) expect(claim?.answer).toContain(project.name);
  }
});

it("distinguishes a project from a lender with the same name and rejects ambiguous requests", () => {
  const name = workspace.projects[0]!.name;
  workspace.loans[0]!.lenderName = name;
  expect(buildClaims(workspace, "NPV for " + name).map((claim) => claim.template)).toEqual(["project"]);
  expect(buildClaims(workspace, "Interest rate at " + name).map((claim) => claim.template)).toEqual(["loan"]);
  expect(buildClaims(workspace, name + "?")).toEqual([]);
});

it("rejects cross-company requests, stale providers and arbitrary history before contacting any provider", async () => {
  expect((await send("Total debt?", { companyId: crypto.randomUUID() })).status).toBe(409);
  expect((await send("Total debt?", { provider: "groq" })).status).toBe(503);
  expect((await send("Total debt?", { messages: ["untrusted"] })).status).toBe(400);
  for (const earlier of ["Total debt?", [{ role: "assistant", content: "Debt is 1" }], Array(5).fill("Total debt?"), ["x".repeat(301)]]) {
    expect((await send("Total debt?", { earlier })).status).toBe(400);
  }
  expect(mockFetch).not.toHaveBeenCalled();
});

it("answers from verified evidence when production has no model", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const reply = await send("What is our DSCR?", {provider:"local"});
  expect(await reply.text()).toContain("[Source: Loan Ledger");
  expect(mockFetch).not.toHaveBeenCalled();
});

it("gives incoming credentials priority, without forwarding a provider's error body", async () => {
  mockFetch.mockResolvedValueOnce(new Response("private-token", {status:401}));
  const reply = await POST(new Request("http://localhost/api/copilot", {
    method:"POST", headers: { "content-type":"application/json", "x-ai-provider":"gemini",
      "x-ai-model":"gemini-2.5-flash", "x-ai-api-key":"private-token" },
    body: JSON.stringify({ companyId:company.id, provider:"gemini", question:"What is our DSCR?" }),
  }));
  const body = await reply.text();
  expect(body).toContain("Invalid or revoked API key for Gemini.");
  expect(body).not.toContain("private-token");
  expect(String(mockFetch.mock.calls[0]?.[0])).toContain("generativelanguage.googleapis.com");
});

it("never estimates missing observations or uses a different fiscal period", async () => {
  workspace.statement.operatingCashFlow = null;
  for (const query of ["What is operating cash flow?", "Total debt for FY24?", "Market capitalisation?"]) {
    expect(await (await send(query)).text()).toContain("That figure is not in your verified financial profile");
  }
  expect(mockFetch).not.toHaveBeenCalled();
});

function simulatedProvider(complete: boolean) {
  mockFetch.mockImplementationOnce(async (_, options) => {
    const request = JSON.parse(String(options?.body));
    const snapshot = JSON.parse(request.messages[0].content.split("\n").at(-1));
    const { template, id } = snapshot.claims[0];
    const answer = JSON.stringify({ answers: [{ template, id }] });
    const event = (delta: string, reason: string | null) => "data: " + JSON.stringify({
      id: "fixture", model: configuredModel, choices: [{ index: 0, delta: { content: delta }, finish_reason: reason }],
    }) + "\n\n";
    const body = event(answer.slice(0, 6), null) + event(answer.slice(6), complete ? "stop" : "length") + "data: [DONE]\n\n";
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  });
}

it("streams only server-rendered answers with local source references through the SDK", async () => {
  simulatedProvider(true);
  const reply = await send("What is our DSCR?");
  expect(reply.headers.get("content-type")).toContain("text/event-stream");
  const output = await reply.text();
  expect(output).toContain("0.6556×");
  expect(output).toContain("[Source: Loan Ledger - Western Mobility Finance");
  expect(output).toContain("Cash flow statement");
  const payload = String(mockFetch.mock.calls[0]?.[1]?.body);
  expect(payload).not.toContain(company.id);
  expect(payload).not.toContain("Urban Charging Hubs");
  expect(payload).not.toContain("Western Mobility Finance");
  expect(payload).not.toContain("Bearer");
});

it("suppresses truncated streams even if the partial text happens to be valid JSON", async () => {
  simulatedProvider(false);
  const output = await (await send("Current ratio?")).text();
  expect(output).not.toContain("0.88");
  expect(output).not.toContain("template");
  expect(output).toContain("Check the connection");
});
