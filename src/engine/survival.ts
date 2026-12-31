import { dec, round, type Decimal, type Numeric } from "./utils";

export interface SurvivalProfileDTO {
  startingCash: Numeric;
  revenue: Numeric;
  costOfGoodsSold: Numeric;
  receivablesDays: number;
  inventoryDays: number;
  payablesDays: number;
  weeklyScheduleJson: readonly {
    week: number;
    weekStart: string;
    inflows: Numeric;
    operatingOutflows: Numeric;
    debtService: Numeric;
    // The demo contains customer receipts. Other schedules can exempt a week's inflow.
    subjectToRevenueDrop?: boolean;
    subjectToArDelay?: boolean;
    // One-time turnaround cash, such as exit proceeds or a new project. Stress never changes it.
    planInflows?: Numeric;
    planOutflows?: Numeric;
  }[];
}

export interface SurvivalStressInput {
  revenueDropPct: Numeric;
  arDelayDays: number;
  arTightenDays: number;
  inventoryCutDays: number;
  apStretchDays: number;
}

export interface SurvivalWeek {
  week: number;
  inflow: number;
  outflow: number;
  debtService: number;
  netCashFlow: number;
  endingCash: number;
}

export interface SurvivalResult {
  weeks: SurvivalWeek[];
  endingCash: number;
  dayZeroWeek: number | null;
  adjustedWeeks: SurvivalWeek[];
  adjustedEndingCash: number;
  adjustedDayZeroWeek: number | null;
  deferredInflow: number;
  workingCapitalUnlocked: number;
  unlockBreakdown: { receivables: number; inventory: number; payables: number };
}

/** Immediate pressure, operational turnaround, medium-term recovery and annual planning. */
export const horizons = [4, 13, 26, 52] as const;
export type Horizon = typeof horizons[number];
export const defaultHorizon: Horizon = 13;

const WEEK = dec(7);
const YEAR = dec(365);
// Keep sevenths of weekly receipts and 365ths of annual flows exact until output.
const SCALE = WEEK.times(YEAR);

function nonnegative(value: Numeric): Decimal {
  const amount = dec(value);
  if (amount.lt(0)) throw new RangeError("Expected a nonnegative amount");
  return amount;
}

function days(value: number): Decimal {
  if (!Number.isSafeInteger(value)) throw new RangeError("Expected whole days");
  return nonnegative(value);
}

export function simulateSurvival(
  profile: SurvivalProfileDTO,
  stress: SurvivalStressInput,
): SurvivalResult {
  const rows = profile.weeklyScheduleJson;
  const horizon = rows.length;
  if (!horizons.some(weeks => weeks === horizon)) throw new RangeError("Expected a 4, 13, 26 or 52-week schedule");
  const drop = nonnegative(stress.revenueDropPct);
  if (drop.gt(100)) throw new RangeError("Revenue drop cannot exceed 100%");
  const retained = dec(100).minus(drop).div(100);
  const delay = days(stress.arDelayDays);
  const tighten = days(stress.arTightenDays);
  const cut = days(stress.inventoryCutDays);
  days(profile.payablesDays);
  if (tighten.gt(days(profile.receivablesDays)) || cut.gt(days(profile.inventoryDays))) {
    throw new RangeError("Cannot reduce receivables or inventory days below zero");
  }

  // The day changes represent a one-time improvement against the annual baseline.
  // Inventory is released at cost. COGS is the annual purchase basis for payables.
  const cost = nonnegative(profile.costOfGoodsSold);
  const receivables = nonnegative(profile.revenue).times(tighten);
  const inventory = cost.times(cut);
  const payables = cost.times(days(stress.apStretchDays));
  const release = receivables.plus(inventory).plus(payables);

  // Spread each week's stressed receipts uniformly. A partial-week delay splits
  // them between two weeks. Receipts after the horizon remain outstanding.
  const receipts = new Map<string, Decimal>();
  let deferred = dec(0);
  function credit(week: Decimal, weightedAmount: Decimal) {
    if (week.gt(horizon)) {
      deferred = deferred.plus(weightedAmount);
      return;
    }
    const key = week.toString();
    receipts.set(key, (receipts.get(key) ?? dec(0)).plus(weightedAmount));
  }

  let previousStart: Decimal | undefined;
  const schedule = rows.map((row, index) => {
    const date = new Date(`${row.weekStart}T00:00:00Z`);
    const start = dec(date.getTime());
    if (row.week !== index + 1 || date.toISOString().slice(0, 10) !== row.weekStart ||
        (previousStart && !start.minus(previousStart).eq(604800000))) {
      throw new RangeError("Expected consecutive weeks numbered from 1");
    }
    previousStart = start;
    const inflow = nonnegative(row.inflows);
    const amount = row.subjectToRevenueDrop === false ? inflow : inflow.times(retained);
    const shift = row.subjectToArDelay === false ? dec(0) : delay;
    const first = dec(row.week).plus(shift.divToInt(WEEK));
    const spill = shift.mod(WEEK);
    credit(first, amount.times(WEEK.minus(spill)));
    credit(first.plus(1), amount.times(spill));
    return {
      week: row.week,
      inflow,
      planned: nonnegative(row.planInflows ?? 0),
      outflow: nonnegative(row.operatingOutflows).plus(nonnegative(row.planOutflows ?? 0)),
      debtService: nonnegative(row.debtService),
    };
  });

  function roll(adjusted: boolean) {
    let cash = dec(profile.startingCash).times(SCALE);
    let dayZeroWeek: number | null = null;
    const weeks = schedule.map(({ week, inflow, planned, outflow, debtService }) => {
      let received = inflow.times(SCALE);
      if (adjusted) {
        received = (receipts.get(String(week)) ?? dec(0)).times(YEAR);
        if (week === 1) received = received.plus(release.times(WEEK));
      }
      received = received.plus(planned.times(SCALE));
      const net = received.minus(outflow.plus(debtService).times(SCALE));
      cash = cash.plus(net);
      if (cash.lt(0)) dayZeroWeek ??= week;
      return {
        week,
        inflow: round(received.div(SCALE)),
        outflow: round(outflow),
        debtService: round(debtService),
        netCashFlow: round(net.div(SCALE)),
        endingCash: round(cash.div(SCALE)),
      };
    });
    return { weeks, dayZeroWeek, endingCash: round(cash.div(SCALE)) };
  }

  const baseline = roll(false);
  const adjusted = roll(true);
  return {
    ...baseline,
    adjustedWeeks: adjusted.weeks,
    adjustedEndingCash: adjusted.endingCash,
    adjustedDayZeroWeek: adjusted.dayZeroWeek,
    deferredInflow: round(deferred.div(WEEK)),
    workingCapitalUnlocked: round(release.div(YEAR)),
    unlockBreakdown: {
      receivables: round(receivables.div(YEAR)),
      inventory: round(inventory.div(YEAR)),
      payables: round(payables.div(YEAR)),
    },
  };
}
