import { calculateRatios, debtServiceCash, type FinancialStatementDTO, type LoanDTO } from "./ratios";
import { phasedRepayment, type ReliefTerms, type Repayment } from "./repayment";
import { Decimal, dec, moneyAmount, round, rounded, safeDiv, type Numeric } from "./utils";

/** Terms agreed with one lender. They replace the common terms for that facility. */
export interface FacilityTerms extends ReliefTerms {
  rateReductionBps: Numeric;
  /** A refinancing or consolidation rate. It replaces the contract rate, so the rate cut is not applied on top. */
  refinanceRatePct: Numeric | null;
  tenureExtensionMonths: number;
  prepayment: Numeric;
  /** Charged on the outstanding balance when terms change, or on the prepayment when nothing else does. */
  feePct: Numeric;
}

export interface DebtScenarioInput {
  rateReductionBps: Numeric;
  tenureExtensionMonths: number;
  principalPaydownFromCash: Numeric;
  /** Restrict the rate cut and extension to one facility. Omit it to change every facility. */
  loanId?: string | null;
  /** Lender-specific terms by loan ID. Facilities without an entry keep the common terms. */
  facilities?: Readonly<Record<string, FacilityTerms>>;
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

/** Whether a scenario changes any repayment term or moves any cash. */
export function changesTerms({ rateReductionBps, tenureExtensionMonths, principalPaydownFromCash, facilities = {} }: DebtScenarioInput) {
  return [rateReductionBps, tenureExtensionMonths, principalPaydownFromCash, ...Object.values(facilities).flatMap(terms => [
    terms.rateReductionBps, terms.refinanceRatePct === null ? 0 : 1, terms.tenureExtensionMonths, terms.prepayment,
    terms.moratoriumMonths, terms.interestOnlyMonths, terms.balloonPct, terms.feePct,
  ])].some(value => !dec(value).isZero());
}

function percentage(input: Numeric): Decimal {
  const value = nonnegative(input);
  if (value.gt(100)) throw new RangeError("Fees and balloon payments cannot exceed 100%");
  return value;
}

/** Resolve each facility's cash, rate, term and repayment profile. Exit proceeds are spent once, in a fixed order. */
export function planFacilities(loans: readonly LoanDTO[], scenario: DebtScenarioInput) {
  const cutPct = nonnegative(scenario.rateReductionBps).div(100);
  const extension = months(scenario.tenureExtensionMonths);
  const available = nonnegative(scenario.principalPaydownFromCash);
  const lenders = new Map<string, string>();
  const only = scenario.loanId ?? null;
  const own = scenario.facilities ?? {};
  if ([only ?? [], Object.keys(own)].flat().some(id => !loans.some(loan => loan.id === id))) {
    throw new Error("Scenario references an unknown loan");
  }

  // Sort a fresh array by the original rates. Stable ties preserve the input order.
  const facilities = loans.map((loan) => {
    if (lenders.has(loan.id)) throw new Error("Duplicate loan ID");
    lenders.set(loan.id, loan.lenderName);
    const principal = nonnegative(loan.principalOutstanding);
    const term = months(loan.remainingMonths);
    if (principal.gt(0) && term.isZero()) throw new RangeError("Outstanding loan requires a positive term");
    const instalment = nonnegative(loan.monthlyRepayment);
    const before = {
      principal,
      ratePct: nonnegative(loan.interestRatePct),
      annualService: { numerator: instalment.mul(12), denominator: dec(1) },
    };
    const terms = own[loan.id];
    const relief = {
      moratoriumMonths: months(terms?.moratoriumMonths ?? 0).toNumber(),
      interestOnlyMonths: months(terms?.interestOnlyMonths ?? 0).toNumber(),
      balloonPct: percentage(terms?.balloonPct ?? 0),
    };
    const selected = only === null || loan.id === only;
    const added = terms ? months(terms.tenureExtensionMonths) : selected ? extension : dec(0);
    const cut = terms ? nonnegative(terms.rateReductionBps).div(100) : selected ? cutPct : dec(0);
    const ratePct = terms && terms.refinanceRatePct !== null ? nonnegative(terms.refinanceRatePct)
      : Decimal.max(0, before.ratePct.minus(cut));
    const relieved = relief.moratoriumMonths > 0 || relief.interestOnlyMonths > 0 || relief.balloonPct.gt(0);
    const renegotiated = relieved || added.gt(0) || !ratePct.eq(before.ratePct);
    const prepaid = Decimal.min(principal, nonnegative(terms?.prepayment ?? 0));
    const fee = percentage(terms?.feePct ?? 0).div(100).mul(renegotiated ? principal : prepaid);
    return { id: loan.id, term, instalment, before, ratePct, added, relief, relieved, prepaid, fee, renegotiated };
  }).sort((a, b) => b.before.ratePct.cmp(a.before.ratePct));

  // Agreed prepayments and fees draw on exit proceeds first and company cash second.
  const fees = facilities.reduce((sum, row) => sum.plus(row.fee), dec(0));
  const required = facilities.reduce((sum, row) => sum.plus(row.prepaid), fees);
  let unspent = Decimal.max(0, available.minus(required));
  const cashFromBalance = Decimal.max(0, required.minus(available));

  // Remaining proceeds repay the highest original rate first.
  const changes = facilities.map((row) => {
    const { before, prepaid, ratePct, term, added, relief } = row;
    const swept = Decimal.min(unspent, before.principal.minus(prepaid));
    unspent = unspent.minus(swept);
    const applied = prepaid.plus(swept);
    const principal = before.principal.minus(applied);
    const unchanged = applied.isZero() && !row.renegotiated;
    const newTerm = term.plus(added);
    const repayment: Repayment | null = row.relieved && principal.gt(0)
      ? phasedRepayment(principal, ratePct, newTerm, relief) : null;
    const level = unchanged ? before.annualService : annualService(principal, ratePct, newTerm);
    const flat = (value: Decimal): Service => ({ numerator: value, denominator: dec(1) });
    return {
      ...row, applied, unchanged, newTerm, repayment,
      after: { principal, ratePct, annualService: repayment ? flat(repayment.firstYear) : level },
      // The recurring service once each lender's relief period has ended.
      settled: { principal, ratePct, annualService: repayment ? flat(repayment.payment.mul(12)) : level },
    };
  });
  return { changes, lenders, unspent, fees, cashFromBalance };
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
  const { changes, lenders, unspent, fees, cashFromBalance } = planFacilities(loans, scenario);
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
    // Prepayments and fees beyond the exit proceeds leave the company's own cash.
    currentAssets: dec(statement.currentAssets).minus(cashFromBalance),
    totalAssets: dec(statement.totalAssets).minus(cashFromBalance),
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

  // Relief lowers the next 12 months. Report the service and coverage that follow it.
  const reliefMonths = Math.max(0, ...changes.map(({ repayment }) =>
    repayment ? repayment.moratoriumMonths + repayment.interestOnlyMonths : 0));
  const later = snapshot(totals(changes.map(loan => loan.settled)), projected, newInterest);
  const relief = reliefMonths ? {
    months: reliefMonths, monthlyDebtService: later.output.monthlyDebtService, dscr: later.output.dscr,
    breachedDscrCovenants: covenants.filter(term => term.metric === "DSCR"
      && evaluate(later, term, dec(term.thresholdValue)).status === "breach").length,
  } : null;

  const impact = {
    before: { ...baseline.output, breachedCovenants: results.filter((r) => r.beforeStatus === "breach").length },
    after: { ...simulated.output, breachedCovenants: results.filter((r) => r.afterStatus === "breach").length },
    appliedPaydown: moneyAmount(changes.reduce((sum, loan) => sum.plus(loan.applied), dec(0))),
    unappliedCash: moneyAmount(unspent),
    fees: moneyAmount(fees),
    cashFromBalance: moneyAmount(cashFromBalance),
    afterRelief: relief,
    allocations: changes.map(({ id, before, after, applied, newTerm, repayment, settled, fee }) => ({
      loanId: id,
      principalPaydown: moneyAmount(applied),
      beforePrincipal: moneyAmount(before.principal),
      afterPrincipal: moneyAmount(after.principal),
      beforeRatePct: round(before.ratePct, 4),
      afterRatePct: round(after.ratePct, 4),
      beforeMonthlyPayment: monthlyPayment(before.annualService),
      afterMonthlyPayment: monthlyPayment(after.annualService),
      afterTermMonths: newTerm.toNumber(),
      fee: moneyAmount(fee),
      relief: repayment && {
        moratoriumMonths: repayment.moratoriumMonths, interestOnlyMonths: repayment.interestOnlyMonths,
        capitalisedInterest: moneyAmount(repayment.capitalised), balloon: moneyAmount(repayment.balloon),
        settledMonthlyPayment: monthlyPayment(settled.annualService),
      },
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
  // The disclosed principal covers the whole book, so terms for a single facility cannot claim it.
  // A lender that keeps its original term still has its principal due within the year.
  const terms = loans.length ? loans.map(loan => scenario.facilities?.[loan.id] ?? scenario) : [scenario];
  const extended = terms.every(row => row.tenureExtensionMonths >= 12);
  const refinanced = scenario.loanId == null && extended ? nonnegative(scheduledPrincipal) : dec(0);
  const { impact, projected, dscr } = debtModel(loans, covenants, statement, scenario, refinanced);
  return {
    debt: impact, scorecard: calculateRatios(projected, loans, dscr), refinancedPrincipal: round(refinanced),
  };
}
