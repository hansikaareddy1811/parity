import type { DebtScenarioInput } from "@/engine/debt";
import { buildForecast, type Forecast, type ForecastRecords, type ScheduleRow } from "@/engine/forecast";
import { defaultHorizon, type Horizon } from "@/engine/survival";
import type { ForecastPlan } from "./planning";
import type { PreparedProfile } from "./prepare-workspace";

export type OutlookBase = Pick<PreparedProfile, "periodEnd" | "statement" | "loans" | "readiness" | "survival" | "schedule">;

/** The verified records a forecast draws on. Reported debt without a ledger leaves repayments unknown. */
export function forecastRecords({ periodEnd, statement, loans, readiness }: Pick<OutlookBase, "periodEnd" | "statement" | "loans" | "readiness">): ForecastRecords {
  return { periodEnd, statement, loans: readiness.loanLedger === "missing" ? null : loans };
}

/** Every module outside 02 SURVIVAL looks at least 13 weeks ahead. */
export const sharedHorizon = (horizon: Horizon): Horizon => horizon < defaultHorizon ? defaultHorizon : horizon;

/** The current forecast with the profile that the cash simulation reads. Null without a current schedule. */
export function outlook(base: OutlookBase, plan: ForecastPlan, terms: DebtScenarioInput | null = null, horizon: Horizon = plan.horizon) {
  const { survival, schedule } = base;
  if (!survival || !schedule) return null;
  const forecast: Forecast = buildForecast(schedule, forecastRecords(base), { ...plan, horizon }, terms);
  const weeklyScheduleJson: ScheduleRow[] = forecast.weeks;
  return {
    forecast,
    profile: {
      ...survival, weeklyScheduleJson,
      startingCash: forecast.completed.length ? String(forecast.startingCash) : schedule.startingCash,
    },
  };
}

/** The contractual outlook that every module shares. */
export function currentOutlook(base: OutlookBase, plan: ForecastPlan) {
  return outlook(base, plan, null, sharedHorizon(plan.horizon))?.profile ?? null;
}
