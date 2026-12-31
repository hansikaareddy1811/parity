import { Decimal, dec, type Numeric } from "./utils";

export interface ReliefTerms {
  /** Months without any payment. Interest is added to the balance. */
  moratoriumMonths: number;
  /** Months that pay interest and leave the balance unchanged. They follow any moratorium. */
  interestOnlyMonths: number;
  /** Share of the balance repaid in one sum at maturity. */
  balloonPct: Numeric;
}

export interface Repayment {
  moratoriumMonths: number;
  interestOnlyMonths: number;
  /** Interest added to the balance during the moratorium. */
  capitalised: Decimal;
  /** The level payment once every relief period has ended. */
  payment: Decimal;
  balloon: Decimal;
  /** Payments that fall due in the next 12 months, including a balloon due in that window. */
  firstYear: Decimal;
  /** Interest from today to maturity. */
  interest: Decimal;
}

const monthlyRate = (ratePct: Decimal) => ratePct.div(1200);

/**
 * Interest and any balance still due when the current instalment runs to maturity.
 * Ledgers round their instalments, so a loan can finish early or leave a residual.
 */
export function contractualRepayment(principal: Decimal, ratePct: Decimal, instalment: Decimal, term: Decimal) {
  const rate = monthlyRate(ratePct);
  let balance = principal;
  let interest = dec(0);
  for (let month = 1; term.gte(month) && balance.gt(0); month++) {
    const accrued = balance.mul(rate);
    interest = interest.plus(accrued);
    balance = Decimal.max(0, balance.plus(accrued).minus(instalment));
  }
  return { interest, residual: balance };
}

/**
 * Price a new repayment profile over the whole remaining term. Relief sits inside that term, and
 * at least one level payment always remains, so longer relief than the term allows is shortened.
 */
export function phasedRepayment(principal: Decimal, ratePct: Decimal, term: Decimal, relief: ReliefTerms): Repayment {
  const months = term.toNumber();
  const moratoriumMonths = Math.min(relief.moratoriumMonths, months - 1);
  const interestOnlyMonths = Math.min(relief.interestOnlyMonths, months - 1 - moratoriumMonths);
  const level = months - moratoriumMonths - interestOnlyMonths;

  const rate = monthlyRate(ratePct);
  const balance = principal.mul(rate.plus(1).pow(moratoriumMonths));
  const interestPayment = balance.mul(rate);
  const balloon = principal.mul(relief.balloonPct).div(100);
  const growth = rate.plus(1).pow(level);
  // Solve balance × growth − payment × (growth − 1) / rate = balloon for the level payment.
  const payment = rate.isZero() ? balance.minus(balloon).div(level)
    : balance.mul(growth).minus(balloon).mul(rate).div(growth.minus(1));

  let firstYear = dec(0);
  for (let month = 1; month <= Math.min(12, months); month++) {
    if (month > moratoriumMonths + interestOnlyMonths) firstYear = firstYear.plus(payment);
    else if (month > moratoriumMonths) firstYear = firstYear.plus(interestPayment);
  }
  if (months <= 12) firstYear = firstYear.plus(balloon);
  return {
    moratoriumMonths, interestOnlyMonths, capitalised: balance.minus(principal), payment, balloon, firstYear,
    // Everything paid less the principal borrowed. Capitalised interest is repaid through the level payments.
    interest: interestPayment.mul(interestOnlyMonths).plus(payment.mul(level)).plus(balloon).minus(principal),
  };
}
