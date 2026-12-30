import { calculateRatios, debtServiceCash, type FinancialStatementDTO, type LoanDTO } from "./ratios";
import { Decimal, dec, moneyAmount, round, rounded, safeDiv, type Numeric } from "./utils";

export interface DebtScenarioInput {
  rateReductionBps: Numeric;
  tenureExtensionMonths: number;
  principalPaydownFromCash: Numeric;
}

export interface CovenantDTO {
  loanId: string;
  metric: "DSCR" | "DEBT_TO_EQUITY" | "CURRENT_RATIO" | "INTEREST_COVERAGE";
  operator: "GTE" | "LTE";
  thresholdValue: Numeric;
}

// Keep recurring service as a fraction through the DSCR calculation. Even a 0% loan
// can have non-terminating annual service (e.g. principal 2 over 7 months gives 24/7).
interface Service {
  numerator: Decimal;
  denominator: Decimal;
}

interface Facility {
  principal: Decimal;
  ratePct: Decimal;
  annualService: Service;
}

/** Contractual calendar-month distance from the verified snapshot, independent of today's date. */
export function remainingMonths(periodEnd: string, maturityDate: string): number {
  function serial(iso: string) {
    const date = new Date(iso + "T00:00:00Z");
    if (date.toISOString().slice(0, 10) !== iso) throw new RangeError("Invalid loan date");
    return dec(date.getUTCFullYear()).mul(12).plus(date.getUTCMonth());
  }
  return round(Decimal.max(0, serial(maturityDate).minus(serial(periodEnd))));
}

function exactPrincipal(loans: readonly Pick<LoanDTO, "principalOutstanding">[]) {
  return loans.reduce((sum, row) => sum.plus(row.principalOutstanding), dec(0));
}

export function ledgerPrincipal(loans: readonly Pick<LoanDTO, "principalOutstanding">[]) {
  return exactPrincipal(loans).toFixed(2);
}

export function debtMatchesLedger(statement: FinancialStatementDTO, loans: readonly LoanDTO[]) {
  return exactPrincipal(loans).eq(statement.totalDebt);
}

function nonnegative(input: Numeric): Decimal {
  const value = dec(input);
  if (value.lt(0)) throw new RangeError("Debt amounts, rates and adjustments must be nonnegative");
  return value;
}

function months(input: number): Decimal {
  const value = nonnegative(input);
  if (!value.isInteger()) throw new RangeError("Loan terms must use whole months");
  return value;
}

// Annualize the fixed monthly annuity before division so DSCR avoids recurring monthly decimals.
// With r in percentage points and A = (1200 + r)^n, annual service is
// P * A / (100 * ((A - 1200^n) / r)). This avoids rounding a reciprocal near 1.
function annualService(principal: Decimal, ratePct: Decimal, term: Decimal): Service {
  if (principal.isZero()) return { numerator: dec(0), denominator: dec(1) };
  if (ratePct.isZero()) return { numerator: principal.mul(12), denominator: term };
  const growth = ratePct.plus(1200).pow(term);
  const annuity = growth.minus(dec(1200).pow(term)).div(ratePct);
  return { numerator: principal.mul(growth).div(100), denominator: annuity };
}

function monthlyPayment({ numerator, denominator }: Service) {
  return moneyAmount(numerator.div(denominator.mul(12)));
}

function totals(loans: readonly Facility[]) {
  let principal = dec(0);
  let exposure = dec(0);
  const groups = new Map<string, Service>();
  for (const loan of loans) {
    principal = principal.plus(loan.principal);
    exposure = exposure.plus(loan.principal.mul(loan.ratePct));
    const { numerator, denominator } = loan.annualService;
    // Combine like terms first. A book of seven-month loans needs only a single factor of seven.
    const key = denominator.toString();
    groups.set(key, { numerator: numerator.plus(groups.get(key)?.numerator ?? 0), denominator });
  }
  const annual = { numerator: dec(0), denominator: dec(1) };
  for (const { numerator, denominator } of groups.values()) {
    // Cross multiply at the shared Decimal precision, without expanding a repayment schedule.
    annual.numerator = annual.numerator.mul(denominator).plus(numerator.mul(annual.denominator));
    annual.denominator = annual.denominator.mul(denominator);
  }
  return { principal, annual, exposure };
}

function snapshot(
  { principal, annual, exposure }: ReturnType<typeof totals>,
  statement: FinancialStatementDTO,
  interestExpense: Decimal,
) {
  const ratios = {
    DSCR: safeDiv(debtServiceCash(statement).mul(annual.denominator), annual.numerator),
    DEBT_TO_EQUITY: dec(statement.totalEquity).gt(0) ? safeDiv(principal, statement.totalEquity) : null,
    // The verified balance is unchanged unless the scenario explicitly terms out a current maturity.
    CURRENT_RATIO: safeDiv(statement.currentAssets, statement.currentLiabilities),
    INTEREST_COVERAGE: safeDiv(statement.ebitda, interestExpense),
  };
  return {
    ratios,
    debtFree: principal.isZero(),
    output: {
      totalDebt: moneyAmount(principal),
      weightedAvgInterestPct: rounded(safeDiv(exposure, principal)),
      monthlyDebtService: monthlyPayment(annual),
      annualDebtService: moneyAmount(annual.numerator.div(annual.denominator)),
      dscr: rounded(ratios.DSCR),
      debtToEquity: rounded(ratios.DEBT_TO_EQUITY),
      currentRatio: rounded(ratios.CURRENT_RATIO),
      interestCoverage: rounded(ratios.INTEREST_COVERAGE),
    },
  };
}

function evaluate(
  state: ReturnType<typeof snapshot>,
  { metric, operator }: CovenantDTO,
  threshold: Decimal,
) {
  const value = state.ratios[metric];
  if (value === null) {
    // No minimum service hurdle remains after every obligation has been extinguished.
    const exempt = state.debtFree && operator === "GTE" &&
      (metric === "DSCR" || metric === "INTEREST_COVERAGE");
    return {
      value: null,
      status: exempt ? "pass" : "breach",
      reason: exempt ? "debt_paid_off" : "unavailable",
    } as const;
  }
  const pass = operator === "GTE" ? value.gte(threshold) : value.lte(threshold);
  return { value: round(value, 4), status: pass ? "pass" : "breach", reason: null } as const;
}

function debtModel(
  loans: readonly LoanDTO[],
  covenants: readonly CovenantDTO[],
  statement: FinancialStatementDTO,
  scenario: DebtScenarioInput,
  refinanced: Decimal,
) {
  const cutPct = nonnegative(scenario.rateReductionBps).div(100);
  const extension = months(scenario.tenureExtensionMonths);
  const available = nonnegative(scenario.principalPaydownFromCash);
  let unspent = available;
  const lenders = new Map<string, string>();

  // Sort a fresh array by the original rates. Stable ties preserve the input order.
  const facilities = loans.map((loan) => {
    if (lenders.has(loan.id)) throw new Error("Duplicate loan ID");
    lenders.set(loan.id, loan.lenderName);
    const principal = nonnegative(loan.principalOutstanding);
    const term = months(loan.remainingMonths);
    if (principal.gt(0) && term.isZero()) throw new RangeError("Outstanding loan requires a positive term");
    const before = {
      principal,
      ratePct: nonnegative(loan.interestRatePct),
      annualService: { numerator: nonnegative(loan.monthlyRepayment).mul(12), denominator: dec(1) },
    };
    return { id: loan.id, term, before };
  }).sort((a, b) => b.before.ratePct.cmp(a.before.ratePct));

  const changes = facilities.map(({ id, term, before }) => {
    const applied = Decimal.min(unspent, before.principal);
    unspent = unspent.minus(applied);
    const principal = before.principal.minus(applied);
    const ratePct = Decimal.max(0, before.ratePct.minus(cutPct));
    const unchanged = applied.isZero() && ratePct.eq(before.ratePct) && extension.isZero();
    const after = {
      principal,
      ratePct,
      annualService: unchanged ? before.annualService : annualService(principal, ratePct, term.plus(extension)),
    };
    return { id, before, after, applied };
  });

  const initial = totals(changes.map((loan) => loan.before));
  const revised = totals(changes.map((loan) => loan.after));
  const interest = nonnegative(statement.interestExpense);
  // Preserve the reported interest basis instead of equating it to a nominal run rate.
  const newInterest = revised.principal.isZero() && initial.principal.gt(0) ? dec(0)
    : initial.exposure.eq(revised.exposure) ? interest : interest.mul(revised.exposure).div(initial.exposure);
  const baseline = snapshot(initial, statement, interest);
  const projected = {
    ...statement, totalDebt: revised.principal, interestExpense: newInterest,
    currentLiabilities: dec(statement.currentLiabilities).minus(refinanced),
  };
  const simulated = snapshot(revised, projected, newInterest);
  const results = covenants.map((term) => {
    const loanName = lenders.get(term.loanId);
    if (loanName === undefined) throw new Error("Covenant references an unknown loan");
    const threshold = dec(term.thresholdValue);
    const before = evaluate(baseline, term, threshold);
    const after = evaluate(simulated, term, threshold);
    return {
      loanId: term.loanId,
      loanName,
      metric: term.metric,
      operator: term.operator,
      threshold: round(threshold, 4),
      beforeValue: before.value,
      afterValue: after.value,
      beforeStatus: before.status,
      afterStatus: after.status,
      beforeReason: before.reason,
      afterReason: after.reason,
      cured: before.status === "breach" && before.reason === null && after.status === "pass",
    };
  });

  const impact = {
    before: { ...baseline.output, breachedCovenants: results.filter((r) => r.beforeStatus === "breach").length },
    after: { ...simulated.output, breachedCovenants: results.filter((r) => r.afterStatus === "breach").length },
    appliedPaydown: moneyAmount(available.minus(unspent)),
    unappliedCash: moneyAmount(unspent),
    allocations: changes.map(({ id, before, after, applied }) => ({
      loanId: id,
      principalPaydown: moneyAmount(applied),
      beforePrincipal: moneyAmount(before.principal),
      afterPrincipal: moneyAmount(after.principal),
      beforeRatePct: round(before.ratePct, 4),
      afterRatePct: round(after.ratePct, 4),
      beforeMonthlyPayment: monthlyPayment(before.annualService),
      afterMonthlyPayment: monthlyPayment(after.annualService),
    })),
    covenants: results,
  };
  return { impact, projected, dscr: simulated.ratios.DSCR };
}

export function simulateDebt(
  loans: readonly LoanDTO[], covenants: readonly CovenantDTO[],
  statement: FinancialStatementDTO, scenario: DebtScenarioInput,
) {
  return debtModel(loans, covenants, statement, scenario, dec(0)).impact;
}

/** The public case study assumes the disclosed principal due within a year
 * is refinanced outside that window with a full-year extension. It is not
 * a second source of cash. Real ledgers never infer this maturity split. */
export function simulateRefinancing(
  loans: readonly LoanDTO[], covenants: readonly CovenantDTO[],
  statement: FinancialStatementDTO, scenario: DebtScenarioInput, scheduledPrincipal: Numeric,
) {
  const refinanced = scenario.tenureExtensionMonths >= 12 ? nonnegative(scheduledPrincipal) : dec(0);
  const { impact, projected, dscr } = debtModel(loans, covenants, statement, scenario, refinanced);
  return {
    debt: impact, scorecard: calculateRatios(projected, loans, dscr), refinancedPrincipal: round(refinanced),
  };
}
