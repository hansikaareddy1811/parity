import { z } from "zod";
import type { AllocationLimits, CompanyPosition } from "@/engine/allocation";
import type { FacilityTerms } from "@/engine/debt";
import type { ForecastState } from "@/engine/forecast";
import { defaultHorizon, horizons, type SurvivalStressInput } from "@/engine/survival";
import type { MoneyDTO } from "@/engine/utils";
import { num } from "./format";

// Planning inputs are assumptions. They never enter a verified table.
export const amount = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/);
export const flow = z.string().regex(/^-?(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/);
export const percent = (max: number) => z.number().min(0).max(max).refine(value => Number(value.toFixed(4)) === value);
const whole = (max: number, min = 0) => z.int().min(min).max(max);

export const facilityTerms = z.strictObject({
  rateReductionBps: whole(600),
  refinanceRatePct: percent(40).nullable(),
  tenureExtensionMonths: whole(60),
  prepayment: amount,
  moratoriumMonths: whole(24),
  interestOnlyMonths: whole(36),
  balloonPct: percent(100),
  feePct: percent(10),
}) satisfies z.ZodType<FacilityTerms>;
export type LenderTerms = z.infer<typeof facilityTerms>;
export const lenderTerms = z.record(z.uuid(), facilityTerms);

export const noTerms: LenderTerms = {
  rateReductionBps: 0, refinanceRatePct: null, tenureExtensionMonths: 0, prepayment: "0",
  moratoriumMonths: 0, interestOnlyMonths: 0, balloonPct: 0, feePct: 0,
};

/** One lender's terms in words, for the lab, the save dialog and the dossier. */
export function describeTerms(terms: LenderTerms) {
  return [
    terms.refinanceRatePct !== null ? "refinanced at " + num(terms.refinanceRatePct) + "%"
      : terms.rateReductionBps ? terms.rateReductionBps + " bps lower" : "",
    terms.tenureExtensionMonths ? terms.tenureExtensionMonths + "-month extension" : "",
    terms.moratoriumMonths ? terms.moratoriumMonths + "-month moratorium" : "",
    terms.interestOnlyMonths ? terms.interestOnlyMonths + "-month interest-only period" : "",
    terms.balloonPct ? num(terms.balloonPct, 0) + "% balloon" : "",
    Number(terms.prepayment) ? num(terms.prepayment as `${number}`) + " Cr prepaid" : "",
    terms.feePct ? num(terms.feePct) + "% fee" : "",
  ].filter(Boolean).join(", ") || "original terms";
}

export const proposalInput = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  initialCapex: amount,
  workingCapital: amount,
  terminalValue: amount,
  cashFlows: z.array(flow).min(1).max(30),
  rampUpYears: whole(10),
  discountRatePct: percent(60).nullable(),
  taxRatePct: percent(60),
  depreciationRatePct: percent(100),
  riskScore: whole(10, 1),
  strategicImportance: whole(10, 1),
}).refine(row => Number(row.initialCapex) + Number(row.workingCapital) > 0, { path: ["initialCapex"] });
export type Proposal = z.infer<typeof proposalInput>;
export const maxProposals = 12;

export const defaultWacc = 12;
export const capitalPlan = z.strictObject({
  budget: amount.nullable(),
  minimumCashReserve: amount,
  maxRiskScore: whole(10, 1),
  waccPct: percent(30),
  proposals: z.array(proposalInput).max(maxProposals)
    .refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
  // Exit costs and time to sell are assumptions. The project ledger does not record them.
  exits: z.record(z.uuid(), z.strictObject({ costPct: percent(100), months: whole(60) })),
});
export type CapitalPlan = z.infer<typeof capitalPlan>;

export const emptyPlan: CapitalPlan = {
  budget: null, minimumCashReserve: "0", maxRiskScore: 7, waccPct: defaultWacc, proposals: [], exits: {},
};
export const planLimits = ({ budget, minimumCashReserve, maxRiskScore, waccPct }: CapitalPlan): AllocationLimits =>
  ({ budget, minimumCashReserve, maxRiskScore, waccPct });

/** The verified cash and debt position that a recommendation has to respect. */
export function companyPosition(
  { closingCash, loans }: { closingCash: MoneyDTO | null; loans: CompanyPosition["loans"] },
  debt: { dscr: number | null; breachedCovenants: number },
): CompanyPosition {
  return { cash: closingCash, loans, dscr: debt.dscr, breachedCovenants: debt.breachedCovenants };
}

/** Each company keeps one saved plan beside its debt scenarios. The kind keeps the two apart. */
export const planRecord = z.object({ kind: z.literal("capital_plan"), revision: z.int().positive(), plan: z.unknown() });
export type SavedPlan = { revision: number; plan: CapitalPlan };
type Records = readonly { assumptionsJson: unknown }[];
function readRecord<Plan>(scenarios: Records, record: typeof planRecord | typeof turnaroundRecord, plan: z.ZodType<Plan>, empty: Plan) {
  for (const { assumptionsJson } of scenarios) {
    const found = record.safeParse(assumptionsJson).data;
    if (found) return { revision: found.revision, plan: plan.safeParse(found.plan).data ?? empty };
  }
  return { revision: 0, plan: empty };
}
export const savedPlan = (scenarios: Records): SavedPlan => readRecord(scenarios, planRecord, capitalPlan, emptyPlan);

const weekStart = z.iso.date();
export const maxWeeks = 52;
/** Forecast choices. The confirmed 13-week schedule is never changed by them. */
export const forecastPlan = z.strictObject({
  horizon: z.literal(horizons),
  debtBasis: z.enum(["contractual", "restructured"]),
  planWeek: weekStart.nullable(),
  prefilled: z.boolean(),
  edits: z.record(weekStart, z.strictObject({ inflows: amount.optional(), operatingOutflows: amount.optional() }))
    .refine(rows => Object.keys(rows).length <= maxWeeks * 2),
  actuals: z.array(z.strictObject({
    weekStart, receipts: amount, outflows: amount,
    forecast: z.strictObject({ inflows: amount, operatingOutflows: amount, debtService: amount }),
  })).max(maxWeeks),
}) satisfies z.ZodType<ForecastState & { debtBasis: string }>;
export type ForecastPlan = z.infer<typeof forecastPlan>;
export const defaultForecast: ForecastPlan = {
  horizon: defaultHorizon, debtBasis: "contractual", planWeek: null, prefilled: false, edits: {}, actuals: [],
};

export const noStress = { revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0 } satisfies SurvivalStressInput;
export type SurvivalControls = { [Control in keyof typeof noStress]: number };

/** A private company's turnaround plan. The debt terms stay in the saved scenario it names. */
export const turnaroundPlan = forecastPlan.extend({
  /** The first week of the schedule that the edits and actual weeks belong to. */
  scheduleStart: weekStart.nullable(),
  scenarioId: z.uuid().nullable(),
  controls: z.strictObject({
    revenueDropPct: whole(100), arDelayDays: whole(91), arTightenDays: whole(3650), inventoryCutDays: whole(3650), apStretchDays: whole(90),
  }),
});
export type TurnaroundPlan = z.infer<typeof turnaroundPlan>;
export const emptyTurnaround: TurnaroundPlan = { ...defaultForecast, scheduleStart: null, scenarioId: null, controls: noStress };

export const turnaroundRecord = z.object({ kind: z.literal("turnaround_plan"), revision: z.int().positive(), plan: z.unknown() });
export type SavedTurnaround = { revision: number; plan: TurnaroundPlan };

/** The saved plan as it applies to the current schedule. Edits and actual weeks from an earlier schedule are left out. */
export function savedTurnaround(scenarios: Records, current: {
  schedule: { weeklyScheduleJson: readonly { weekStart: string }[]; receivablesDays: number; inventoryDays: number } | null;
  workingCapital: boolean;
}): SavedTurnaround {
  const { revision, plan } = readRecord(scenarios, turnaroundRecord, turnaroundPlan, emptyTurnaround);
  const scheduleStart = current.schedule?.weeklyScheduleJson[0]?.weekStart ?? null;
  const { horizon, debtBasis, scenarioId, controls } = plan;
  const release = (value: number, limit = 0) => current.workingCapital ? Math.min(value, limit) : 0;
  return { revision, plan: {
    ...(plan.scheduleStart === scheduleStart ? plan : { ...emptyTurnaround, horizon, debtBasis, scenarioId, scheduleStart }),
    controls: {
      ...controls, arTightenDays: release(controls.arTightenDays, current.schedule?.receivablesDays),
      inventoryCutDays: release(controls.inventoryCutDays, current.schedule?.inventoryDays), apStretchDays: release(controls.apStretchDays, 90),
    },
  } };
}
