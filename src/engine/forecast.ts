import { planFacilities, type DebtScenarioInput } from "./debt";
import { datedLoans, isMatured, type LedgerLoanDTO, type PartialStatementDTO } from "./partial";
import { defaultHorizon, type Horizon } from "./survival";
import { Decimal, dec, moneyAmount, round, safeDiv, type MoneyDTO, type Numeric } from "./utils";

/** Where a weekly figure comes from. A figure that matches no verified record was approved by a person. */
export type ForecastSource = "contractual" | "historical" | "user";
export interface WeeklyFlows {
  inflows: string;
  operatingOutflows: string;
  debtService: string;
}
export type Flow = keyof WeeklyFlows;

export interface ScheduleRow extends WeeklyFlows {
  week: number;
  weekStart: string;
}
export interface ForecastWeek extends ScheduleRow {
  sources: Record<Flow, ForecastSource>;
}

export type ForecastLoan = LedgerLoanDTO & { maturityDate: string };

/** Verified records that a forecast can draw on. Null marks a record that is not verified. */
export interface ForecastRecords {
  periodEnd: string | null;
  statement: Pick<PartialStatementDTO, "revenue" | "costOfGoodsSold" | "ebitda">;
  /** Null when debt is reported and no loan ledger is verified. A debt-free company has an empty ledger. */
  loans: readonly ForecastLoan[] | null;
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const YEAR = 365;

function time(iso: string) {
  const date = new Date(iso + "T00:00:00Z");
  if (date.toISOString().slice(0, 10) !== iso) throw new RangeError("Invalid forecast date");
  return date.getTime();
}
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);

/** The first day of each week, counted from `start`. */
export function weekStarts(start: string, count: number) {
  return Array.from({ length: count }, (_, index) => iso(time(start) + index * WEEK));
}

const annualToWeekly = (amount: Decimal) => amount.mul(7).div(YEAR);

export interface OperatingRunRate {
  inflows: string;
  operatingOutflows: string;
  /** The two parts of operating outflows. */
  costOfGoodsSold: string;
  operatingExpenses: string;
}

/**
 * One average week of the verified income statement. At constant working-capital days, collections equal
 * sales and supplier payments equal purchases, so no change in receivables or payables is assumed.
 */
export function operatingRunRate({ revenue, costOfGoodsSold, ebitda }: ForecastRecords["statement"]): OperatingRunRate | null {
  if (revenue === null || costOfGoodsSold === null || ebitda === null) return null;
  const costs = dec(revenue).minus(ebitda);
  // Other income can lift EBITDA above revenue. No outflow can be derived from that statement.
  if (costs.lt(0) || dec(revenue).lt(0)) return null;
  const weekly = (amount: Decimal) => annualToWeekly(amount).toFixed(2);
  return {
    inflows: weekly(dec(revenue)), operatingOutflows: weekly(costs), costOfGoodsSold: weekly(dec(costOfGoodsSold)),
    operatingExpenses: weekly(costs.minus(costOfGoodsSold)),
  };
}

export interface TradeBalances {
  accountsReceivable: Numeric | null;
  inventory: Numeric | null;
  accountsPayable: Numeric | null;
}
export interface WorkingCapitalDays {
  receivablesDays: number | null;
  inventoryDays: number | null;
  payablesDays: number | null;
}

/** Days of sales in receivables, and days of cost in inventory and payables, to the nearest whole day. */
export function workingCapitalDays(
  { accountsReceivable, inventory, accountsPayable }: TradeBalances, { revenue, costOfGoodsSold }: ForecastRecords["statement"],
): WorkingCapitalDays {
  const days = (balance: Numeric | null, flow: Numeric | null) => {
    if (balance === null || flow === null || dec(balance).lt(0) || dec(flow).lt(0)) return null;
    const result = safeDiv(dec(balance).mul(YEAR), flow);
    return result && round(result.toDecimalPlaces(0));
  };
  return {
    receivablesDays: days(accountsReceivable, revenue), inventoryDays: days(inventory, costOfGoodsSold),
    payablesDays: days(accountsPayable, costOfGoodsSold),
  };
}

type Change = ReturnType<typeof planFacilities>["changes"][number];

/** What one facility pays in each month after the reporting close. */
function instalments({ before, after, instalment, term, newTerm, unchanged, repayment }: Change): (month: number) => Decimal {
  if (unchanged) {
    let balance = before.principal;
    const due = new Map<number, Decimal>();
    for (let month = 1; term.gte(month) && balance.gt(0); month++) {
      const owed = balance.plus(balance.mul(before.ratePct).div(1200));
      // The final payment clears whatever the instalments have left unpaid.
      const paid = term.eq(month) ? owed : Decimal.min(instalment, owed);
      due.set(month, paid);
      balance = owed.minus(paid);
    }
    return month => due.get(month) ?? dec(0);
  }
  if (after.principal.isZero()) return () => dec(0);
  const level = after.annualService.numerator.div(after.annualService.denominator.mul(12));
  return month => {
    if (newTerm.lt(month)) return dec(0);
    if (!repayment) return level;
    const { moratoriumMonths, interestOnlyMonths, capitalised, payment, balloon } = repayment;
    if (month <= moratoriumMonths) return dec(0);
    if (month <= moratoriumMonths + interestOnlyMonths) return after.principal.plus(capitalised).mul(after.ratePct).div(1200);
    return newTerm.eq(month) ? payment.plus(balloon) : payment;
  };
}

export interface ServiceSchedule {
  /** Repayments due in each week. */
  weeks: string[];
  /** Prepayments and fees paid from company cash, beyond any exit proceeds. */
  fromCash: MoneyDTO;
  /** Lenders whose loan matured with a balance outstanding. No payment is estimated for them. */
  matured: string[];
}

const noChange: DebtScenarioInput = { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };

/**
 * Place each facility's payments in the week that contains its due day. Every payment falls on the day of the
 * month on which the loan matures. New terms run from the reporting close, exactly as in Debt Lab.
 */
export function debtServiceSchedule(
  { loans, periodEnd }: Pick<ForecastRecords, "loans" | "periodEnd">, starts: readonly string[], terms: DebtScenarioInput = noChange,
): ServiceSchedule | null {
  if (loans === null || periodEnd === null) return null;
  const open = loans.filter(loan => !isMatured(loan));
  const dated = datedLoans(open);
  if (!dated) return null;
  const { changes, cashFromBalance } = planFacilities(dated, terms);
  const due = new Map(open.map(loan => [loan.id, Number(loan.maturityDate.slice(8))]));
  const close = new Date(time(periodEnd));
  const first = time(starts[0]!);
  const totals = starts.map(() => dec(0));
  for (const change of changes) {
    const pay = instalments(change);
    const day = due.get(change.id)!;
    for (let month = 0; ; month++) {
      const last = new Date(Date.UTC(close.getUTCFullYear(), close.getUTCMonth() + month + 1, 0));
      const date = last.setUTCDate(Math.min(day, last.getUTCDate()));
      const week = Math.floor((date - first) / WEEK);
      if (week >= totals.length) break;
      // A close before the month's due day leaves that month's instalment to pay.
      const amount = month === 0 ? (date > close.getTime() ? Decimal.min(change.instalment, change.before.principal) : dec(0)) : pay(month);
      if (week >= 0) totals[week] = totals[week]!.plus(amount);
    }
  }
  return {
    weeks: totals.map(total => total.toFixed(2)), fromCash: moneyAmount(cashFromBalance),
    matured: loans.filter(isMatured).map(loan => loan.lenderName),
  };
}

export interface ForecastPrefill {
  startingCash: Numeric | null;
  days: WorkingCapitalDays;
  weeks: ({ week: number; weekStart: string } & Record<Flow, string | null>)[];
  matured: string[];
  /** Every weekly figure and day count could be derived. */
  complete: boolean;
}

/** Fill the default schedule from verified records. A figure without a verified source stays blank. */
export function prefillForecast(records: ForecastRecords, startingCash: Numeric | null, balances: TradeBalances): ForecastPrefill | null {
  if (records.periodEnd === null) return null;
  const starts = weekStarts(iso(time(records.periodEnd) + DAY), defaultHorizon);
  const operating = operatingRunRate(records.statement);
  const service = debtServiceSchedule(records, starts);
  const days = workingCapitalDays(balances, records.statement);
  return {
    startingCash, days, matured: service?.matured ?? [],
    weeks: starts.map((weekStart, index) => ({
      week: index + 1, weekStart, inflows: operating?.inflows ?? null, operatingOutflows: operating?.operatingOutflows ?? null,
      debtService: service?.weeks[index] ?? null,
    })),
    complete: startingCash !== null && operating !== null && service !== null && Object.values(days).every(value => value !== null),
  };
}

/** Tag a figure by the verified record it matches. */
export function sourceOf(value: Numeric, derived: Numeric | null | undefined, source: Exclude<ForecastSource, "user">): ForecastSource {
  return derived != null && dec(value).eq(derived) ? source : "user";
}

/** A finished week. It keeps the projection it was measured against. */
export interface ActualWeek {
  weekStart: string;
  receipts: string;
  /** All cash paid out, including debt service. */
  outflows: string;
  forecast: WeeklyFlows;
}

export interface WeekVariance {
  forecastReceipts: MoneyDTO;
  forecastOutflows: MoneyDTO;
  /** Actual less forecast. Positive receipts help cash and positive outflows hurt it. */
  receipts: MoneyDTO;
  outflows: MoneyDTO;
  net: MoneyDTO;
}

export function weekVariance(forecast: WeeklyFlows, actual: { receipts: Numeric; outflows: Numeric }): WeekVariance {
  const paid = dec(forecast.operatingOutflows).plus(forecast.debtService);
  const receipts = dec(actual.receipts).minus(forecast.inflows);
  const outflows = dec(actual.outflows).minus(paid);
  return {
    forecastReceipts: moneyAmount(dec(forecast.inflows)), forecastOutflows: moneyAmount(paid),
    receipts: moneyAmount(receipts), outflows: moneyAmount(outflows), net: moneyAmount(receipts.minus(outflows)),
  };
}

export interface ForecastState {
  horizon: Horizon;
  /** Replace the confirmed weeks with figures derived from verified records. */
  prefilled: boolean;
  /** Management's own receipts and operating outflows, by week start. */
  edits: Readonly<Record<string, Partial<Pick<WeeklyFlows, "inflows" | "operatingOutflows">>>>;
  actuals: readonly ActualWeek[];
  /** The week in which the restructuring's prepayments and fees are paid. Null uses the first week of the schedule. */
  planWeek: string | null;
}

export interface CompletedWeek extends ActualWeek {
  variance: WeekVariance;
  /** Cash at the end of the week, from actual receipts and outflows. */
  closingCash: MoneyDTO;
}

export interface Forecast {
  /** Opening cash after every completed week. */
  startingCash: MoneyDTO;
  weeks: ForecastWeek[];
  completed: CompletedWeek[];
  /** Total debt service in the open weeks, for the selected terms and for the schedule as confirmed. */
  debtService: MoneyDTO;
  contractualDebtService: MoneyDTO;
  /** Debt service follows the restructured plan. */
  restructured: boolean;
  /** Prepayments and fees included in an open week. */
  oneTime: { weekStart: string; amount: MoneyDTO } | null;
  matured: string[];
}

export interface Schedule {
  startingCash: Numeric;
  weeklyScheduleJson: readonly ScheduleRow[];
}

const total = (values: readonly string[]) => values.reduce((sum, value) => sum.plus(value), dec(0));
const average = (values: readonly string[]) => total(values).div(values.length).toFixed(2);

/**
 * Derive the current forecast from the confirmed 13 weeks. Later weeks use verified averages and the loan ledger,
 * completed weeks move to history, and the confirmed schedule itself never changes.
 * Pass `terms` to replace contractual repayments with a restructured plan.
 */
export function buildForecast(
  schedule: Schedule, records: ForecastRecords, state: ForecastState, terms: DebtScenarioInput | null = null,
): Forecast {
  const confirmed = schedule.weeklyScheduleJson;
  const start = confirmed[0]!.weekStart;
  // Actuals belong to one schedule. A renewed schedule starts without them.
  const actuals = state.actuals.filter((row, index) => row.weekStart === iso(time(start) + index * WEEK));
  const done = actuals.length;
  const starts = weekStarts(start, Math.max(confirmed.length, done + state.horizon));
  const operating = operatingRunRate(records.statement);
  const contract = debtServiceSchedule(records, starts);
  // Without verified records, later weeks repeat the average of the weeks a person confirmed.
  const typical: WeeklyFlows = {
    inflows: average(confirmed.map(row => row.inflows)), operatingOutflows: average(confirmed.map(row => row.operatingOutflows)),
    debtService: average(confirmed.map(row => row.debtService)),
  };
  const plan = terms && debtServiceSchedule(records, starts, terms);
  const planIndex = plan ? Math.max(0, starts.indexOf(state.planWeek ?? start)) : -1;

  const rows = starts.map((weekStart, index) => {
    const saved = confirmed[index];
    const base = saved && !state.prefilled ? saved
      : { ...typical, ...saved, ...operating, debtService: contract?.weeks[index] ?? (saved ?? typical).debtService };
    const contractual = dec(base.debtService);
    const edit = state.edits[weekStart];
    const inflows = edit?.inflows ?? base.inflows;
    const operatingOutflows = edit?.operatingOutflows ?? base.operatingOutflows;
    const debtService = plan ? dec(plan.weeks[index]!).plus(index === planIndex ? plan.fromCash : 0).toFixed(2) : base.debtService;
    return {
      weekStart, inflows, operatingOutflows, debtService, contractual,
      sources: {
        inflows: sourceOf(inflows, operating?.inflows, "historical"),
        operatingOutflows: sourceOf(operatingOutflows, operating?.operatingOutflows, "historical"),
        // Restructured terms are management's plan until the lender signs them.
        debtService: sourceOf(debtService, contract?.weeks[index], "contractual"),
      },
    };
  });

  let cash = dec(schedule.startingCash);
  const completed = actuals.map((row): CompletedWeek => {
    cash = cash.plus(row.receipts).minus(row.outflows);
    return { ...row, variance: weekVariance(row.forecast, row), closingCash: moneyAmount(cash) };
  });
  const open = rows.slice(done, done + state.horizon);
  return {
    startingCash: moneyAmount(cash), completed,
    weeks: open.map(({ weekStart, inflows, operatingOutflows, debtService, sources }, index) =>
      ({ week: index + 1, weekStart, inflows, operatingOutflows, debtService, sources })),
    debtService: moneyAmount(total(open.map(row => row.debtService))),
    contractualDebtService: moneyAmount(open.reduce((sum, row) => sum.plus(row.contractual), dec(0))),
    restructured: plan !== null,
    oneTime: plan && planIndex >= done && planIndex < done + state.horizon && dec(plan.fromCash).gt(0)
      ? { weekStart: starts[planIndex]!, amount: plan.fromCash } : null,
    matured: contract?.matured ?? [],
  };
}

/** Close the first open week with its actual cash and move the forecast on by one week. */
export function rollForward<State extends ForecastState>(
  state: State, forecast: Pick<Forecast, "weeks">, actual: { receipts: string; outflows: string },
): State {
  if (dec(actual.receipts).lt(0) || dec(actual.outflows).lt(0)) throw new RangeError("Actual cash flows must be nonnegative");
  const { weekStart, inflows, operatingOutflows, debtService } = forecast.weeks[0]!;
  return {
    ...state, actuals: [...state.actuals, { weekStart, ...actual, forecast: { inflows, operatingOutflows, debtService } }],
  };
}
