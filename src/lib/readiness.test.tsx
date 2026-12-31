import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataRequired } from "@/components/pilot/DataRequired";
import { PrecisionDatumRail } from "@/components/radar/PrecisionDatumRail";
import type { VerifiedProfile } from "@/db/repository";
import { canRestructure, simulateAvailableDebt } from "@/engine/partial";
import { gensolDemo } from "@/fixtures/gensol";
import { reportSections } from "@/reports/sections";
import { DebtLedger } from "@/app/debt/DebtLedger";
import { buildClaims } from "@/ai/copilot-evidence";
import { computeSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS } from "@/sandbox/presets";
import { presetIds } from "@/sandbox/types";
import { railReadings } from "./datum-rail";
import { prepareProfile, prepareWorkspace } from "./prepare-workspace";
import { itemFromHash, itemHref, pillarRequirements } from "./readiness";
import type { Workspace } from "./workspace";
import { savedPlan, savedTurnaround } from "@/lib/planning";

const source = structuredClone(gensolDemo);
Object.assign(source.companies[0]!, { isDemo: false });
const statement = (type: string) => source.financialStatements.filter(row => row.statementType === type);
const empty: VerifiedProfile = {
  company: source.companies[0]!, financialStatements: [], survivalProfile: null, projects: [], loans: [], covenants: [],
};
const complete: VerifiedProfile = {
  company: source.companies[0]!, financialStatements: source.financialStatements, survivalProfile: source.survivalProfiles[0]!,
  projects: source.projects, loans: source.loans, covenants: source.covenants,
};
const unchanged = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

function open(profile: Partial<VerifiedProfile>) {
  const data = prepareProfile({ ...empty, ...profile });
  const debt = simulateAvailableDebt(data.loans, data.covenants, data.statement, unchanged);
  const readings = railReadings(data.scorecard, data.statement, debt, 0, { readiness: data.readiness, totalDebt: data.statement.totalDebt });
  const workspace: Workspace = {
    ...data, financialStatements: { ...empty, ...profile }.financialStatements, companies: [], scenarios: [],
    capitalPlan: savedPlan([]), turnaround: savedTurnaround([], { schedule: null, workingCapital: false }), documents: [], sources: {}, lastConfirmation: undefined,
  };
  return { data, debt, readings, workspace, report: reportSections(workspace, "baseline", "Verified baseline") };
}
const rail = (readings: ReturnType<typeof railReadings>) =>
  renderToStaticMarkup(<PrecisionDatumRail readings={readings} solved={false} onSelect={() => {}} />);
const live = (readings: ReturnType<typeof railReadings>) => readings.filter(row => row.status).map(row => row.id);

describe("Independent module activation", () => {
  it("opens an empty company with every record missing", () => {
    const { data, readings, report } = open({});
    expect(data).toMatchObject({ periodLabel: null, survival: null, completeness: { completed: 0, total: 6, pct: 0 }, flags: [], issues: [] });
    expect(new Set(Object.values(data.readiness))).toEqual(new Set(["missing"]));
    expect(live(readings)).toEqual([]);
    expect(report).toMatchObject({ status: "Partial profile", period: "Period not verified · INR in crores" });
  });

  it("opens liquidity and solvency from the balance sheet only", () => {
    const { data, readings, report } = open({ financialStatements: statement("balance_sheet") });
    expect(data.readiness).toMatchObject({ balanceSheet: "verified", incomeStatement: "missing", loanLedger: "missing" });
    expect(data.completeness.pct).toBe(17);
    expect(data.scorecard.ratios).toMatchObject({ currentRatio: 0.88, debtToEquity: 3.25, netMarginPct: null, dscr: null });
    expect(live(readings)).toEqual(["liquidity", "solvency"]);
    expect(data.survival).toBeNull();
    expect(report.sections[0]!.summary[0]![1].value).toBe("Not graded");
    expect(report.sections[3]!.summary[0]![1].value).toBe("Data required");
  });

  it("grades complete statements without a cash schedule and keeps Survival locked", () => {
    const { data, readings, report } = open({ ...complete, survivalProfile: null });
    expect(data.scorecard).toEqual(prepareWorkspace(complete)!.scorecard);
    expect(live(readings)).toHaveLength(6);
    expect(data).toMatchObject({ survival: null, readiness: { cashSchedule: "missing" }, completeness: { pct: 83 } });
    expect(prepareWorkspace({ ...complete, survivalProfile: null })).toBeNull();
    expect(report.sections.map(section => section.number)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08"]);
    expect(report.sections[1]!.note).toContain("needs 13 weeks");
  });

  it("opens debt exposure and repayments from the loan ledger only", () => {
    const { data, debt, readings, workspace, report } = open({ loans: source.loans });
    expect(data.readiness).toMatchObject({ loanLedger: "verified", balanceSheet: "missing" });
    expect(data.debtPosition).toMatchObject({ status: "unavailable", governs: "loan_ledger", governingDebt: "1300.00" });
    expect(debt.before).toMatchObject({ totalDebt: 1300, dscr: null, debtToEquity: null });
    expect(debt.before.monthlyDebtService).toBeGreaterThan(0);
    expect(canRestructure(data.loans)).toBe(false);
    expect(live(readings)).toEqual([]);
    expect(report.sections[3]!.tables[1]!.rows).toHaveLength(4);
    expect(buildClaims(workspace, "What is our monthly debt service?").map(claim => claim.answer).join()).toContain("Monthly debt service totals");
  });

  it("opens Capital from projects alone and Survival from a schedule alone with working capital locked", () => {
    expect(open({ projects: source.projects }).data.portfolio.projects).toHaveLength(5);
    const { survival, readiness } = open({ survivalProfile: complete.survivalProfile }).data;
    expect(readiness.cashSchedule).toBe("verified");
    expect(survival).toMatchObject({ workingCapital: false, revenue: "0" });
    expect(open({ survivalProfile: complete.survivalProfile, financialStatements: statement("income_statement") }).data.survival)
      .toMatchObject({ workingCapital: true, revenue: "1460.00" });
  });

  it("uses the newest period without borrowing another year's figures", () => {
    const newer = structuredClone(statement("income_statement")[0]!);
    Object.assign(newer, { id: "00000000-0000-4000-8000-000000000099", periodLabel: "FY26" });
    Object.assign(newer.lineItemsJson!, { periodStart: "2025-04-01", periodEnd: "2026-03-31" });
    const { data } = open({ ...complete, financialStatements: [...source.financialStatements, newer] });
    expect(data).toMatchObject({ periodLabel: "FY26", readiness: { incomeStatement: "verified", balanceSheet: "missing", cashFlow: "missing", cashSchedule: "renewal" } });
    expect(data.statement.totalDebt).toBeNull();
    expect(data.issues.filter(issue => issue.title === "Reporting period mismatch").map(issue => issue.item)).toEqual(["balanceSheet", "cashFlow"]);
  });

  it("does not ask a debt-free company for a loan ledger", () => {
    const [balance] = structuredClone(statement("balance_sheet"));
    balance!.totalDebt = "0.00";
    const { data } = open({ ...complete, loans: [], covenants: [], financialStatements: [balance!, ...source.financialStatements.slice(1)] });
    expect(data.readiness.loanLedger).toBe("not_required");
    expect(data.completeness.pct).toBe(100);
    expect(data.scorecard.indicators.debtServicing).not.toBeNull();
  });
});

describe("Data required on the Precision Datum Rail", () => {
  it("centers a locked pillar with no value, grade or lit lens and names its missing records", () => {
    const { readings } = open({ financialStatements: statement("balance_sheet") });
    const servicing = readings.find(row => row.id === "debtServicing")!;
    expect(servicing).toMatchObject({ status: null, live: "—", position: 50, gap: "Data required", inputs: [] });
    expect(servicing.needs.map(need => [need.label, need.ready, need.href])).toEqual([
      ["Loan Ledger", false, "/data#loan-ledger"], ["Income Statement", false, "/data#income-statement"],
      ["Cash Flow Statement", false, "/data#cash-flow-statement"],
    ]);
    expect(readings.find(row => row.id === "efficiency")!.needs.map(need => need.ready)).toEqual([false, true]);
    const html = rail(readings);
    expect(html.match(/<button[^>]*data-status="required"[^>]*data-position="50"/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Debt Servicing fader, DSCR —, Data required"');
    // Only the two graded pillars have a lit lens.
    expect(html.match(/drop-shadow\(0 0 2px var\(--signal\)\)/g)).toHaveLength(2);
  });

  it("explains the missing statement and links to its upload section", () => {
    const html = rail(open({ loans: source.loans }).readings);
    expect(html).toContain("Confirm the balance sheet for the active reporting period.");
    expect(html).toMatch(/href="\/data#balance-sheet"[^>]*>Upload in 00 DATA/);
    expect(html).not.toMatch(/data-status="(?:healthy|watch|distressed)" data-position/);
  });

  it.each(presetIds)("leaves the %s demo rail without a data required state", id => {
    const state = computeSandbox(SANDBOX_PRESETS[id]);
    const readings = railReadings(state.scorecard, state.base.statement, state.debt, state.refinancedPrincipal);
    expect(readings.every(row => row.status && !row.needs.length)).toBe(true);
    expect(rail(readings)).not.toContain("Data required");
  });

  it("maps every pillar requirement and module card to a Data Hub section", () => {
    const { readiness } = open({}).data;
    for (const need of pillarRequirements("debtServicing", readiness)) expect(itemFromHash(need.href.replace("/data", ""))).toBe(need.item);
    expect(itemFromHash("#reconciliation")).toBeNull();
    const card = renderToStaticMarkup(<DataRequired items={["cashSchedule"]} readiness={{ ...readiness, cashSchedule: "renewal" }} title="Renew" reason="Old" />);
    expect(card).toContain("Needs renewal");
    expect(card).toContain('href="' + itemHref("cashSchedule") + '"');
    expect(card).toContain("Renew in 00 DATA");
    expect(renderToStaticMarkup(<DataRequired items={["cashSchedule"]} readiness={{ ...readiness, cashSchedule: "verified" }} title="Ready" reason="" />)).toBe("");
  });
});

describe("Covenants not assessed", () => {
  it("never reports a reassuring zero without covenant terms", () => {
    const { data, debt, readings, report } = open({ ...complete, covenants: [] });
    expect(readings.at(-1)!.inputs).toContainEqual(["Loan covenants", "Covenants not assessed"]);
    expect(report.sections[3]!.tables[0]!.rows[3]!.map(cell => cell.value)).toEqual(["Breached covenants", "Not assessed", "Not assessed"]);
    expect(report.sections[3]!.tables[2]).toMatchObject({ rows: [], empty: expect.stringContaining("Covenants not assessed") });
    expect(renderToStaticMarkup(<DebtLedger loans={data.loans} impact={debt} pending={[]} />)).toContain("Covenant Breach Monitor");
  });

  it("marks configured terms as pending until their statements arrive, then evaluates every breach", () => {
    const { report } = open({ loans: source.loans, covenants: source.covenants });
    expect(report.sections[3]!.tables[0]!.rows[3]![1]!.value).toBe("Not assessed");
    expect(report.sections[3]!.tables[2]!.rows.map(row => row.at(-1)!.value)).toEqual(Array(4).fill("NOT ASSESSED"));
    const full = open(complete);
    expect(full.report.sections[3]!.tables[0]!.rows[3]![1]!.value).toBe(full.debt.before.breachedCovenants);
    expect(full.debt.before.breachedCovenants).toBeGreaterThan(0);
    expect(full.readings.at(-1)!.inputs.flat()).not.toContain("Covenants not assessed");
    for (const id of presetIds) expect(computeSandbox(SANDBOX_PRESETS[id]).debt.covenants.length).toBeGreaterThan(0);
  });
});

it("discloses both debt figures in the dossier and Co-Pilot while they disagree", () => {
  const [first, ...rest] = source.loans;
  const { report, workspace, data } = open({ ...complete, loans: [{ ...first!, principalOutstanding: "555.00" }, ...rest] });
  expect(data.debtPosition).toMatchObject({ status: "required", balanceSheetDebt: "1300.00", unreconciledDebtDifference: "45.00" });
  expect(report.sections[3]!.note).toContain("a difference of 45.00 Cr. This difference has not been reconciled.");
  const answer = buildClaims(workspace, "What is our total debt?").map(claim => claim.answer).join();
  expect(answer).toContain("₹1,300.00 Cr");
  expect(answer).toContain("₹1,255.00 Cr");
});
