import { planLimits, companyPosition, noStress, type CapitalPlan, type ForecastPlan, type SurvivalControls } from "./planning";
import { outlook, sharedHorizon, type OutlookBase } from "./outlook";
import type { PreparedProfile } from "./prepare-workspace";
import type { Workspace } from "./workspace";
import type { PortfolioSummary, ProjectDTO } from "@/engine/capital";
import { changesTerms, type DebtScenarioInput } from "@/engine/debt";
import { canRestructure, datedLoans, projectHealth, simulateAvailableDebt, type PartialScorecard } from "@/engine/partial";
import { cashAfterPlan } from "@/engine/restructuring";
import { simulateSurvival } from "@/engine/survival";
import {
  addPlanCash, allocateCash, claimInvestments, compareTurnaround, exitCash, noDebtPlan, portfolioValue, type TurnaroundOutcome,
} from "@/engine/turnaround-plan";
import type { MoneyDTO } from "@/engine/utils";

export type SavedTerms = Pick<Workspace["scenarios"][number]["assumptionsJson"],
  "rateReductionBps" | "tenureExtensionMonths" | "applyFreedCash" | "loanId" | "facilities">;
type Loans = PreparedProfile["loans"];

/**
 * Read saved Debt Lab terms against the current ledger and exit decisions. Terms for a loan that has left the
 * ledger are never applied to the others, and a loan without a remaining term cannot take new ones.
 */
export function readSavedTerms(saved: SavedTerms, loans: Loans, freedCash: MoneyDTO):
  { state: "orphaned" | "undated"; terms: null } | { state: "ready"; terms: DebtScenarioInput } {
  const ids = [saved.loanId ?? [], Object.keys(saved.facilities ?? {})].flat();
  if (ids.some(id => !loans.some(loan => loan.id === id))) return { state: "orphaned", terms: null };
  if (!canRestructure(loans)) return { state: "undated", terms: null };
  return { state: "ready", terms: {
    rateReductionBps: saved.rateReductionBps, tenureExtensionMonths: saved.tenureExtensionMonths, loanId: saved.loanId ?? null,
    facilities: saved.facilities ?? {}, principalPaydownFromCash: saved.applyFreedCash ? freedCash : 0,
  } };
}

type Impact = Pick<ReturnType<typeof simulateAvailableDebt>,
  "before" | "after" | "allocations" | "covenants" | "appliedPaydown" | "unappliedCash" | "fees" | "cashFromBalance">;

export interface TurnaroundInput {
  base: OutlookBase & Pick<PreparedProfile, "covenants" | "closingCash" | "scorecard">;
  /** Projects with the decisions being tested, and their evaluation. */
  projects: readonly ProjectDTO[];
  portfolio: PortfolioSummary;
  capital: CapitalPlan;
  forecast: ForecastPlan;
  controls: SurvivalControls;
  /** Debt Lab terms in the plan. Null when none are chosen. */
  terms: DebtScenarioInput | null;
  /** The demo supplies its own debt result, which carries the disclosed refinancing assumption. */
  debt?: { impact: Impact; scorecard: PartialScorecard };
}

const unchanged: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

/** One plan from Survival, Capital and Debt Lab: a single cash pool, and the baseline beside the combined result. */
export function turnaroundView({ base, projects, portfolio, capital, forecast, controls, terms, debt }: TurnaroundInput) {
  const { loans, statement, covenants, closingCash } = base;
  const hasLedger = base.readiness.loanLedger !== "missing";
  const impact: Impact = debt?.impact ?? simulateAvailableDebt(loans, covenants, statement, terms ?? unchanged);
  const projected = debt?.scorecard ?? (terms && projectHealth(statement, loans, terms)) ?? base.scorecard;

  const lenders = new Map(loans.map(loan => [loan.id, loan.lenderName]));
  const position = companyPosition({
    closingCash: cashAfterPlan(impact.cashFromBalance, closingCash),
    loans: impact.allocations.map(row => ({
      lenderName: lenders.get(row.loanId)!, principalOutstanding: row.afterPrincipal, interestRatePct: row.afterRatePct,
    })),
  }, impact.after);
  const limits = planLimits(capital);
  const claims = claimInvestments(capital.proposals, projects, limits, position, closingCash, capital.exits);
  const exits = exitCash(projects, capital.exits);

  const horizon = sharedHorizon(forecast.horizon);
  const current = outlook(base, forecast, null, horizon);
  const before = current && simulateSurvival(current.profile, noStress);
  // The combined plan always pays the restructured terms, whichever basis 02 SURVIVAL is showing.
  // Until management dates the plan, its prepayments and fees fall in the first week that is still open.
  const planWeek = forecast.planWeek ?? current?.forecast.weeks[0]!.weekStart ?? null;
  const planned = terms && datedLoans(loans) ? outlook(base, { ...forecast, planWeek }, terms, horizon) : current;
  const cash = planned && addPlanCash(planned.profile.weeklyScheduleJson,
    { receipts: exits.receipts, debt: terms ? impact : noDebtPlan, investments: claims.allocation.capitalDeployed });
  const after = planned && cash && simulateSurvival({ ...planned.profile, weeklyScheduleJson: cash.weeks }, controls);

  const outcome = (score: PartialScorecard, state: Impact["before"], survival: typeof before, npv: MoneyDTO | null): TurnaroundOutcome => ({
    grade: score.distressGrade, shortfallWeek: survival ? survival.adjustedDayZeroWeek : undefined,
    closingCash: survival?.adjustedEndingCash ?? null,
    totalDebt: hasLedger ? state.totalDebt : null, monthlyDebtService: hasLedger ? state.monthlyDebtService : null, dscr: state.dscr,
    breachedCovenants: impact.covenants.length ? state.breachedCovenants : null, portfolioNpv: npv,
  });
  const baseline = outcome(base.scorecard, impact.before, before, portfolioValue(portfolio.projects.map(row => ({ ...row, decision: "continue" as const }))));
  const combined = outcome(projected, impact.after, after, portfolioValue(portfolio.projects, claims.allocation.portfolioNpv));

  const { committedCash } = claims.review;
  return {
    /** The verified grade, before any plan. */
    scorecard: base.scorecard,
    /** The grade under the selected debt terms. */
    projected,
    horizon, controls, terms: terms && changesTerms(terms) ? terms : null, baseline, combined, changes: compareTurnaround(baseline, combined), claims, limits, position, impact, exits,
    forecast: current?.forecast ?? null, baselineCash: before, combinedCash: after, afterHorizon: cash?.afterHorizon ?? 0,
    allocation: allocateCash({
      openingCash: closingCash, exitProceeds: exits.proceeds, exitCosts: exits.costs, workingCapital: after?.workingCapitalUnlocked ?? 0,
      prepayments: impact.appliedPaydown, fees: impact.fees, committedCapex: committedCash,
      investments: claims.allocation.capitalDeployed, waiting: claims.waiting, minimumReserve: capital.minimumCashReserve,
    }),
    /** At least one module contributes a step beyond the verified baseline. */
    hasPlan: Boolean(terms && changesTerms(terms)) || exits.receipts.length > 0 || Object.values(controls).some(Boolean)
      || Number(claims.allocation.capitalDeployed) > 0 || Number(claims.waiting) > 0,
  };
}
export type TurnaroundView = ReturnType<typeof turnaroundView>;

/** The debt terms that a private company's plan names, with the reason when they cannot be used. */
export function selectedTerms(data: Pick<Workspace, "scenarios" | "loans" | "portfolio">, scenarioId: string | null) {
  const scenario = data.scenarios.find(row => row.id === scenarioId);
  return scenario ? { name: scenario.name, ...readSavedTerms(scenario.assumptionsJson, data.loans, data.portfolio.freedCashFromExits) } : null;
}

export type PlanData = TurnaroundInput["base"]
  & Pick<Workspace, "company" | "scenarios" | "projects" | "portfolio" | "capitalPlan" | "turnaround" | "debtPosition">;

/** Only what the planning pages read. Citations and history stay on the server. */
export function planData(data: PlanData): PlanData {
  const {
    company, periodEnd, statement, loans, covenants, readiness, survival, schedule, closingCash, scorecard,
    scenarios, projects, portfolio, capitalPlan, turnaround, debtPosition,
  } = data;
  return {
    company, periodEnd, statement, loans, covenants, readiness, survival, schedule, closingCash, scorecard,
    scenarios, projects, portfolio, capitalPlan, turnaround, debtPosition,
  };
}

/** A private company's saved plan. A page passes its unsaved edits as overrides. */
export function workspaceTurnaround(data: Omit<PlanData, "company" | "debtPosition">, live: Partial<Pick<TurnaroundInput, "projects" | "portfolio" | "capital" | "terms">> = {}) {
  const { plan } = data.turnaround;
  const { projects, portfolio } = { ...data, ...live };
  return turnaroundView({
    base: data, projects, portfolio, capital: data.capitalPlan.plan, forecast: plan, controls: plan.controls,
    // Exit proceeds in the terms follow the decisions being tested.
    terms: selectedTerms({ ...data, portfolio }, plan.scenarioId)?.terms ?? null, ...live,
  });
}
