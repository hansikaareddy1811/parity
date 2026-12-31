import { z } from "zod";
import type { CovenantDTO } from "@/engine/debt";
import type { DraftCell } from "./drafts";

export type CovenantMetric = CovenantDTO["metric"];

/** The four facility covenants a reviewer can enter. The limit's direction follows from its name. */
export const covenantRules = [
  { metric: "DSCR", operator: "GTE", field: "minDscr", label: "Minimum DSCR", name: "DSCR" },
  { metric: "DEBT_TO_EQUITY", operator: "LTE", field: "maxDebtToEquity", label: "Maximum debt to equity", name: "Debt to equity" },
  { metric: "CURRENT_RATIO", operator: "GTE", field: "minCurrentRatio", label: "Minimum current ratio", name: "Current ratio" },
  { metric: "INTEREST_COVERAGE", operator: "GTE", field: "minInterestCoverage", label: "Minimum interest coverage", name: "Interest coverage" },
] as const satisfies readonly { metric: CovenantMetric; operator: CovenantDTO["operator"]; field: string; label: string; name: string }[];

export const covenantFields: readonly string[] = covenantRules.map(rule => rule.field);
export const covenantLabel = (field: string) => covenantRules.find(rule => rule.field === field)?.label;
export const metricNames = Object.fromEntries(covenantRules.map(rule => [rule.metric, rule.name])) as Record<CovenantMetric, string>;

/** A multiple such as 1.25. A zero limit could never be tested, so blank means no covenant. */
export const covenantLimit = z.string().trim().regex(/^\d{1,4}(\.\d{1,4})?$/).refine(value => Number(value) > 0);
export const covenantLimits = z.strictObject({
  DSCR: covenantLimit.nullable(), DEBT_TO_EQUITY: covenantLimit.nullable(),
  CURRENT_RATIO: covenantLimit.nullable(), INTEREST_COVERAGE: covenantLimit.nullable(),
});
export type CovenantLimits = z.infer<typeof covenantLimits>;
/** The limits a page was showing. They are compared as stored, whatever wrote them. */
export const shownLimits = z.strictObject({
  DSCR: z.string().nullable(), DEBT_TO_EQUITY: z.string().nullable(),
  CURRENT_RATIO: z.string().nullable(), INTEREST_COVERAGE: z.string().nullable(),
});
/** Drop the padding zeros of a stored limit, so 1.2500 is edited as 1.25. */
export const limitText = (limit: string | null) => limit?.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") ?? "";

/** One facility's limits as stored, with null for each covenant it does not have. */
export function readLimits(covenants: readonly (Omit<CovenantDTO, "thresholdValue"> & { thresholdValue: string })[], loanId: string) {
  return Object.fromEntries(covenantRules.map(({ metric, operator }) => [metric,
    covenants.find(row => row.loanId === loanId && row.metric === metric && row.operator === operator)?.thresholdValue ?? null])) as CovenantLimits;
}

const absent = /^(?:n\/?a|nil|none|not applicable|[-–—]*)$/i;
export function parseLimit(text: string) {
  const value = text.trim().replace(/\s*(?:x|×|times)$/i, "");
  return covenantLimit.safeParse(value).success ? value : null;
}

/** An optional covenant can stay blank. Text that is not a usable limit must be corrected first. */
export function unreadLimit(field: string, cell: DraftCell) {
  return covenantFields.includes(field) && !cell.value?.trim() && !cell.corrected && !absent.test(cell.sourceExcerpt.trim());
}
