import type { CompanyPosition } from "@/engine/allocation";
import { changesTerms, simulateRefinancing, type DebtScenarioInput } from "@/engine/debt";
import { detectRedFlags } from "@/engine/red-flags";
import { cashAfterPlan } from "@/engine/restructuring";
import { defaultHorizon, simulateSurvival } from "@/engine/survival";
import { outlook, sharedHorizon } from "@/lib/outlook";
import { companyPosition, defaultForecast, emptyPlan } from "@/lib/planning";
import { turnaroundView, type TurnaroundInput } from "@/lib/turnaround";
import { prepareWorkspace } from "@/lib/prepare-workspace";
import type { CompanyWorkspaceDTO, SandboxOverlayState } from "./types";

export function baselineOverlay(): SandboxOverlayState {
  return {
    survivalControls: { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0 },
    projectDecisions: {},
    debtControls: { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: false },
    savedScenarios: [],
    missionDismissed: false,
  };
}

export function prepareSandbox(preset: CompanyWorkspaceDTO, choices: SandboxOverlayState["projectDecisions"]) {
  const workspace = {
    ...preset, projects: preset.projects.map(row => ({ ...row, decision: choices[row.id] ?? row.decision })),
  };
  const base = prepareWorkspace(workspace);
  if (!base) throw new Error("Invalid sandbox preset");
  return { workspace, base };
}

type Prepared = ReturnType<typeof prepareSandbox>;

/** Every demo debt figure uses this, so each view shares the disclosed refinancing assumption. */
export function refinanceSandbox({ workspace, base }: Prepared, terms: DebtScenarioInput) {
  const principal = workspace.financialStatements.find(row => row.statementType === "cash_flow")?.lineItemsJson?.scheduledPrincipal;
  return simulateRefinancing(base.loans, base.covenants, base.statement, terms, typeof principal === "string" ? principal : 0);
}

export function computeSandbox(
  preset: CompanyWorkspaceDTO,
  overlay = baselineOverlay(),
  prepared = prepareSandbox(preset, overlay.projectDecisions),
) {
  const { workspace, base } = prepared;
  const { portfolio, loans } = base;
  const { debtControls } = overlay;
  const terms = { ...debtControls, principalPaydownFromCash: debtControls.applyFreedCash ? portfolio.freedCashFromExits : 0 };
  const { debt, scorecard, refinancedPrincipal } = refinanceSandbox(prepared, terms);
  const forecastPlan = overlay.forecast ?? defaultForecast;
  // The weekly outlook pays contractual repayments until the visitor selects the restructured plan.
  const plannedTerms = changesTerms(terms) ? terms : null;
  const { forecast, profile } = outlook(base, forecastPlan,
    forecastPlan.debtBasis === "restructured" ? plannedTerms : null, sharedHorizon(forecastPlan.horizon))!;
  const survival = simulateSurvival(profile, overlay.survivalControls);
  const retained = portfolio.projects.filter(row => row.decision !== "exit");
  const flags = detectRedFlags(scorecard, retained, loans);
  const objectives = {
    // The mission always tests the operational 13 weeks. A longer view can still show a later shortfall.
    survive: survival.adjustedDayZeroWeek === null || survival.adjustedDayZeroWeek > defaultHorizon,
    capital: retained.every(row => row.verdict !== "exit"),
    covenants: debt.after.breachedCovenants === 0,
  };
  const completed = Object.values(objectives).filter(Boolean).length;
  return {
    base, workspace, overlay, scorecard, flags, portfolio, survival, debt, refinancedPrincipal,
    objectives, completed, isSolved: completed === 3, forecastPlan, forecast, profile, plannedTerms,
    adjustedDayZeroWeek: survival.adjustedDayZeroWeek, afterBreachedCovenants: debt.after.breachedCovenants,
  };
}

/** The demo's plan across Survival, Capital and Debt Lab. Call it where it is shown, because it values every proposal. */
export function sandboxTurnaround(
  { base, overlay, portfolio, debt, scorecard, forecastPlan, plannedTerms }: ReturnType<typeof computeSandbox>,
  live: Partial<Pick<TurnaroundInput, "projects" | "portfolio" | "capital">> = {},
) {
  return turnaroundView({
    base, projects: base.projects, portfolio, capital: overlay.capitalPlan ?? emptyPlan, forecast: forecastPlan,
    controls: overlay.survivalControls, terms: plannedTerms, debt: { impact: debt, scorecard }, ...live,
  });
}

/** The live projection's debt, and its cash after any agreed prepayments and fees. */
export function sandboxPosition({ base, debt }: Pick<ReturnType<typeof computeSandbox>, "base" | "debt">): CompanyPosition {
  const lenders = new Map(base.loans.map(loan => [loan.id, loan.lenderName]));
  return companyPosition({
    closingCash: cashAfterPlan(debt.cashFromBalance, base.closingCash),
    loans: debt.allocations.map(row => ({
      lenderName: lenders.get(row.loanId)!, principalOutstanding: row.afterPrincipal, interestRatePct: row.afterRatePct,
    })),
  }, debt.after);
}
