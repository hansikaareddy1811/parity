import { planFacilities, type DebtScenarioInput, type FacilityTerms } from "./debt";
import type { LoanDTO } from "./ratios";
import { contractualRepayment, phasedRepayment } from "./repayment";
import { Decimal, dec, moneyAmount, type MoneyDTO, type Numeric } from "./utils";

export interface FacilityCost {
  loanId: string;
  interestBefore: MoneyDTO;
  interestAfter: MoneyDTO;
}

export interface LifetimeCost {
  /** Interest from the reporting close to each facility's maturity. */
  interest: MoneyDTO;
  fees: MoneyDTO;
  /** Balloons, plus any balance the current instalments leave unpaid at maturity. */
  dueAtMaturity: MoneyDTO;
  facilities: FacilityCost[];
}

const unchanged: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };
const noRelief = { moratoriumMonths: 0, interestOnlyMonths: 0, balloonPct: 0 };

type Contracts = Map<string, ReturnType<typeof contractualRepayment>>;

// Every comparison shares the same contracts, so walk each repayment schedule once.
function readContracts(loans: readonly LoanDTO[]): Contracts {
  return new Map(planFacilities(loans, unchanged).changes.map(({ id, before, instalment, term }) =>
    [id, contractualRepayment(before.principal, before.ratePct, instalment, term)]));
}

function costs({ changes, fees }: ReturnType<typeof planFacilities>, contracts: Contracts) {
  let interest = dec(0);
  let dueAtMaturity = dec(0);
  const facilities = changes.map(({ id, after, newTerm, unchanged, repayment }): FacilityCost => {
    const contract = contracts.get(id)!;
    let cost = contract.interest;
    let final: Decimal = contract.residual;
    if (after.principal.isZero()) {
      cost = dec(0);
      final = dec(0);
    } else if (!unchanged) {
      const schedule = repayment ?? phasedRepayment(after.principal, after.ratePct, newTerm, noRelief);
      cost = schedule.interest;
      final = schedule.balloon;
    }
    interest = interest.plus(cost);
    dueAtMaturity = dueAtMaturity.plus(final);
    return { loanId: id, interestBefore: moneyAmount(contract.interest), interestAfter: moneyAmount(cost) };
  });
  return { interest, fees, dueAtMaturity, facilities };
}

/** Total interest and fees over the life of the loan book. A longer term can cost more than it saves each month. */
export function lifetimeCost(loans: readonly LoanDTO[], scenario: DebtScenarioInput): LifetimeCost {
  const { interest, fees, dueAtMaturity, facilities } = costs(planFacilities(loans, scenario), readContracts(loans));
  return { interest: moneyAmount(interest), fees: moneyAmount(fees), dueAtMaturity: moneyAmount(dueAtMaturity), facilities };
}

export type ComparisonKey = "baseline" | "rate" | "tenure" | "combined";
type Outcome = { monthlyDebtService: MoneyDTO; dscr: number | null; breachedCovenants: number };
export interface ScenarioOutcome extends Outcome {
  key: ComparisonKey;
  lifetimeInterest: MoneyDTO;
  fees: MoneyDTO;
  dueAtMaturity: MoneyDTO;
  /** Interest and fees less the baseline interest. Positive means the relief costs more overall. */
  extraCost: MoneyDTO;
}

const neutral: FacilityTerms = {
  ...noRelief, rateReductionBps: 0, refinanceRatePct: null, tenureExtensionMonths: 0, prepayment: 0, feePct: 0,
};

/** Isolate one lever. A lender with its own terms keeps them, so the common terms never reach it. */
function only(scenario: DebtScenarioInput, lever: "rate" | "tenure"): DebtScenarioInput {
  const facilities = Object.fromEntries(Object.entries(scenario.facilities ?? {}).map(([id, terms]) => [id, {
    ...neutral, feePct: terms.feePct, ...(lever === "rate"
      ? { rateReductionBps: terms.rateReductionBps, refinanceRatePct: terms.refinanceRatePct }
      : { tenureExtensionMonths: terms.tenureExtensionMonths }),
  }]));
  return {
    ...unchanged, loanId: scenario.loanId, facilities,
    ...(lever === "rate" ? { rateReductionBps: scenario.rateReductionBps } : { tenureExtensionMonths: scenario.tenureExtensionMonths }),
  };
}

/**
 * Compare the current baseline with each lever on its own and with the complete plan.
 * A column whose lever is not set is null, so an unset term never reads as a result.
 */
export function compareRestructuring(
  loans: readonly LoanDTO[], scenario: DebtScenarioInput, simulate: (terms: DebtScenarioInput) => { after: Outcome },
): Record<ComparisonKey, ScenarioOutcome | null> {
  const contracts = readContracts(loans);
  const baseline = costs(planFacilities(loans, unchanged), contracts);
  function outcome(key: ComparisonKey, terms: DebtScenarioInput): ScenarioOutcome | null {
    const plan = planFacilities(loans, terms);
    if (key !== "baseline" && plan.changes.every(row => row.unchanged)) return null;
    const { monthlyDebtService, dscr, breachedCovenants } = simulate(terms).after;
    const cost = costs(plan, contracts);
    return {
      key, monthlyDebtService, dscr, breachedCovenants, lifetimeInterest: moneyAmount(cost.interest),
      fees: moneyAmount(cost.fees), dueAtMaturity: moneyAmount(cost.dueAtMaturity),
      extraCost: moneyAmount(cost.interest.plus(cost.fees).minus(baseline.interest)),
    };
  }
  return {
    baseline: outcome("baseline", unchanged),
    rate: outcome("rate", only(scenario, "rate")),
    tenure: outcome("tenure", only(scenario, "tenure")),
    combined: outcome("combined", scenario),
  };
}

/** Coverage a lender expects before the cheaper option is preferred. */
const DSCR_FLOOR = "1.25";

/**
 * Pick the option to take to lenders. Fewer breached covenants come first, then coverage of at least 1.25×,
 * then the lowest lifetime cost, and last the lower monthly payment. Null when no terms are set.
 */
export function recommendStrategy(outcomes: Record<ComparisonKey, ScenarioOutcome | null>): ScenarioOutcome | null {
  const options = [outcomes.rate, outcomes.tenure, outcomes.combined].flatMap(row => row ? [row] : []);
  const covered = (row: ScenarioOutcome) => Number(row.dscr !== null && dec(row.dscr).gte(DSCR_FLOOR));
  return options.sort((a, b) => a.breachedCovenants - b.breachedCovenants || covered(b) - covered(a)
    || dec(a.extraCost).cmp(b.extraCost) || dec(a.monthlyDebtService).cmp(b.monthlyDebtService))[0] ?? null;
}

/** The lenders a plan changes, highest rate first, and what it saves each month. */
export function planReach(loans: readonly LoanDTO[], scenario: DebtScenarioInput, { before, after }: Record<"before" | "after", { monthlyDebtService: Numeric }>) {
  return {
    loanIds: planFacilities(loans, scenario).changes.filter(row => !row.unchanged).map(row => row.id),
    monthlySaving: moneyAmount(Decimal.max(0, dec(before.monthlyDebtService).minus(after.monthlyDebtService))),
  };
}

/** Closing cash once the plan's prepayments and fees are paid. New projects cannot spend the same cash. */
export function cashAfterPlan(cashFromBalance: Numeric, closingCash: Numeric | null): MoneyDTO | null {
  if (closingCash === null) return null;
  const left = dec(closingCash).minus(cashFromBalance);
  return moneyAmount(left.gt(0) ? left : dec(0));
}

/** Cash the plan needs beyond what the company holds. Null when closing cash is not verified. */
export function cashShortfall(cashFromBalance: Numeric, closingCash: Numeric | null): MoneyDTO | null {
  if (closingCash === null) return null;
  const gap = dec(cashFromBalance).minus(closingCash);
  return moneyAmount(gap.gt(0) ? gap : dec(0));
}
