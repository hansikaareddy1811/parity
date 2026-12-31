import type { AllocationDecision, AllocationLimits, AllocationPlan, ProjectRecommendation } from "@/engine/allocation";
import type { ProjectDTO } from "@/engine/capital";
import type { MoneyDTO } from "@/engine/utils";
import { money, num, pct } from "./format";

const cr = (value: MoneyDTO | null) => money(value) + " Cr";
export const actionTone = { approve: "good", continue: "good", defer: "watch", exit: "bad" } as const;

export function years(value: number | null, beyond: string) {
  return value === null ? beyond : num(value, 1) + (num(value, 1) === "1.0" ? " year" : " years");
}

export const wholeYears = (count: number) => count + (count === 1 ? " year" : " years");

/** The deciding reason, short enough for the table. */
export function projectReason({ action, reasons }: ProjectRecommendation) {
  if (action === "exit") return "Worth more sold";
  if (action === "continue") return "Worth more kept";
  if (reasons.includes("strategic")) return "Strategic, so review the sale";
  return reasons.includes("risk") ? "Above your risk limit" : "Short of cash";
}

/** Every reason behind a ledger project's recommendation, with the figures it used. */
export function projectReasons(row: ProjectRecommendation, project: Pick<ProjectDTO, "riskScore" | "strategicImportance" | "remainingCapex">,
  limits: AllocationLimits) {
  return row.reasons.map(reason => ({
    value: `Five more years are worth ${cr(row.holdValue)} after the remaining capex. A sale is worth ${cr(row.exitValue)}.`,
    exit_value: `A sale is worth ${cr(row.exitValue)} after costs and the wait for proceeds. Five more years are worth ${cr(row.holdValue)}.`,
    strategic: `Strategic importance is ${project.strategicImportance}/10, so review the sale before you decide.`,
    risk: `Risk is ${project.riskScore}/10, above your limit of ${limits.maxRiskScore}. Hold the remaining ${cr(project.remainingCapex as MoneyDTO)} of capex.`,
    liquidity: `It needs ${cr(row.capexShortfall)} beyond its own annual cash flow. The cash above your reserve does not cover that.`,
    debt: `Both values use ${pct(row.hurdlePct)}, the rate on the costliest loan, because debt repayment comes first.`,
  })[reason]);
}

/** Every reason behind a proposal's approval or deferral. */
export function proposalReasons({ proposal, reasons }: AllocationDecision, plan: AllocationPlan, limits: AllocationLimits) {
  return reasons.map(reason => ({
    selected: "In the combination that adds the most value within your limits.",
    risk: `Risk is ${proposal.riskScore}/10, above your limit of ${limits.maxRiskScore}.`,
    npv: `It adds no value at a discount rate of ${pct(proposal.discountRatePct)}.`,
    debt: `It earns less than the ${pct(plan.debt.ratePct)} charged by ${plan.debt.lenderName}. Repaying that loan comes first.`,
    capital: `It needs ${cr(proposal.capitalRequired)}. ${cr(plan.spendable)} is available.`,
    displaced: "It fits on its own, but another combination adds more value with the same cash.",
    no_limit: "Set a budget, or verify closing cash, to test this proposal.",
  })[reason]);
}
