import { simulateRefinancing } from "@/engine/debt";
import { detectRedFlags } from "@/engine/red-flags";
import { simulateSurvival } from "@/engine/survival";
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

export function computeSandbox(
  preset: CompanyWorkspaceDTO,
  overlay = baselineOverlay(),
  prepared = prepareSandbox(preset, overlay.projectDecisions),
) {
  const { workspace, base } = prepared;
  const { portfolio, statement, loans, covenants } = base;
  const survival = simulateSurvival(base.survival, overlay.survivalControls);
  const { debtControls } = overlay;
  const principal = preset.financialStatements.find(row => row.statementType === "cash_flow")?.lineItemsJson?.scheduledPrincipal;
  const { debt, scorecard, refinancedPrincipal } = simulateRefinancing(loans, covenants, statement, {
    ...debtControls, principalPaydownFromCash: debtControls.applyFreedCash ? portfolio.freedCashFromExits : 0,
  }, typeof principal === "string" ? principal : 0);
  const retained = portfolio.projects.filter(row => row.decision !== "exit");
  const flags = detectRedFlags(scorecard, retained, loans);
  const objectives = {
    survive: survival.adjustedDayZeroWeek === null,
    capital: retained.every(row => row.verdict !== "exit"),
    covenants: debt.after.breachedCovenants === 0,
  };
  const completed = Object.values(objectives).filter(Boolean).length;
  return {
    base, workspace, overlay, scorecard, flags, portfolio, survival, debt, refinancedPrincipal,
    objectives, completed, isSolved: completed === 3,
    adjustedDayZeroWeek: survival.adjustedDayZeroWeek, afterBreachedCovenants: debt.after.breachedCovenants,
  };
}
