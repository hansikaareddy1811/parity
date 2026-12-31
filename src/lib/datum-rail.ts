import type { simulateDebt } from "@/engine/debt";
import type { PartialScorecard, PartialStatementDTO } from "@/engine/partial";
import { debtServiceCash, type FinancialStatementDTO, type IndicatorStatus } from "@/engine/ratios";
import { dec, type Numeric } from "@/engine/utils";
import { covenantStyle, money, multiple, num } from "./format";
import { covenantsNotAssessed, pillarRequirements, type Readiness } from "./readiness";

export const pillars = {
  liquidity: "Liquidity", solvency: "Solvency", profitability: "Profitability",
  efficiency: "Efficiency", cashFlow: "Cash Flow", debtServicing: "Debt Servicing",
} as const;

export type Pillar = keyof typeof pillars;
type Debt = Pick<ReturnType<typeof simulateDebt>, "after" | "covenants">;
type Unit = "×" | "%" | "Cr";

// Visual travel only. The engine grades unrounded data, including secondary
// conditions such as interest coverage. A display value never overrides its grade.
export function datumPosition(status: IndicatorStatus, distance: number | null, span: number) {
  if (distance === null || !Number.isFinite(distance) || !(span > 0)) {
    return { healthy: 50, watch: 40, distressed: 14 }[status];
  }
  const travel = Math.min(1, Math.abs(distance) / span);
  if (status === "healthy") return 50 + 42 * travel;
  if (status === "watch") return 49 - 19 * travel;
  return 28 - 20 * travel;
}

function amount(value: Numeric | null) {
  return value === null ? "Unavailable" : money(dec(value).toString()) + " Cr";
}

function delta(distance: number | null, unit: Unit) {
  if (distance === null) return "Distance unavailable";
  if (distance === 0) return "At parity";
  const magnitude = Math.abs(distance);
  const digits = magnitude < 0.005 ? 4 : 2;
  const label = unit === "Cr" ? amount(magnitude) : num(magnitude, digits) + (unit === "%" ? " pp" : unit);
  return distance < 0 ? "−" + label + " below parity" : "+" + label + " above parity";
}

// A verified profile grades solvency on its governing debt figure. A simulation uses the revised loan book.
type Basis = { readiness: Readiness; totalDebt: Numeric | null };

export function railReadings(score: PartialScorecard, s: PartialStatementDTO, debt: Debt, refinanced = 0, verified?: Basis) {
  const r = score.ratios;
  const service = debt.after;
  const term = debt.covenants.find(c => c.metric === "DSCR");
  const style = term && covenantStyle(r.dscr, term.threshold, term.afterStatus === "breach" ? term.operator : undefined);
  const fallback = score.dscrBasis === "ebitdaMinusCapex";
  function reading(id: Pillar, short: string, metric: string, value: number | null, target: number,
    unit: Unit, span: number, inputs: () => [string, string][], lever: string, href: "/survival" | "/capital" | "/debt") {
    const status = score.indicators[id];
    const ceiling = id === "solvency";
    const limit = (ceiling ? "≤ " : "≥ ") + (unit === "Cr" ? amount(target) : num(target) + unit);
    // Without its source records a pillar has no grade, value or fader travel. Center it and stop there.
    if (status === null) {
      return {
        id, short, name: pillars[id], metric, status, live: "—", threshold: limit, gap: "Data required",
        inputs: [], lever, href, position: 50, needs: verified ? pillarRequirements(id, verified.readiness) : [],
      };
    }
    const distance = value === null ? null : dec(value).minus(target).mul(ceiling ? -1 : 1).toNumber();
    const near = value !== null && value !== target && num(value) === num(target);
    const precision = near ? 4 : 2;
    const live = value === null ? "—" : unit === "Cr" ? money(value) :
      unit === "%" ? num(value, precision) + unit : multiple(value, (id === "debtServicing" && style) || { digits: precision, prefix: "" });
    const secondary = distance !== null && distance >= 0 && status !== "healthy";
    const gap = secondary && distance === 0 ? "At displayed threshold" : delta(distance, unit);
    return {
      id, short, name: pillars[id], metric, status, live, threshold: limit, gap, inputs: inputs(), lever, href,
      position: datumPosition(status, secondary ? null : distance, span), needs: [],
    };
  }
  return [
    reading("liquidity", "LIQ", "Current ratio", r.currentRatio, 1.5, "×", 0.75,
      () => [["Current assets", amount(s.currentAssets)], ["Current liabilities", amount(dec(s.currentLiabilities!).minus(refinanced))],
        ...(refinanced ? [["Refinanced beyond one year", amount(refinanced)] as [string, string]] : [])],
      "Test how faster collections and longer supplier terms affect the cash shortfall.", "/survival"),
    reading("solvency", "SOL", "Debt to equity", r.debtToEquity, 1.5, "×", 1.5,
      () => [["Total debt", amount(verified ? verified.totalDebt : service.totalDebt)], ["Total equity", amount(s.totalEquity)]],
      r.debtToEquity === null ? "Equity must be positive to measure leverage. Review outstanding debt." :
        "Lower leverage creates headroom. Test a principal repayment from project exits.", "/debt"),
    reading("profitability", "PROF", "Net margin", r.netMarginPct, 5, "%", 10,
      () => [["Net income", amount(s.netIncome)], ["Revenue", amount(s.revenue)]],
      "Check which projects earn less than their cost of capital.", "/capital"),
    reading("efficiency", "EFF", "Asset turnover", r.assetTurnover, 1, "×", 0.75,
      () => [["Revenue", amount(s.revenue)], ["Total assets", amount(s.totalAssets)]],
      "Review capital tied up in assets that generate little revenue.", "/capital"),
    reading("cashFlow", "CF", "Free cash flow", r.freeCashFlow, 0, "Cr", Math.max(1, dec(s.capex ?? 0).abs().toNumber()),
      () => [["Operating cash flow", amount(s.operatingCashFlow)], ["Capital spending", amount(s.capex)]],
      "Healthy cash flow also requires positive operating cash. Test working capital changes.", "/survival"),
    reading("debtServicing", "DEBT", "DSCR", r.dscr, 1.5, "×", 0.75,
      // This pillar opens only when every statement field that the function reads is verified.
      () => [[fallback ? "EBITDA less capex" : "Operating cash flow", amount(debtServiceCash(s as FinancialStatementDTO))],
        ["Annual debt service", amount(service.annualDebtService)],
        ["Interest coverage · ≥ 3.00×", multiple(r.interestCoverage)],
        ...(term ? [["Loan covenant · DSCR", (term.operator === "GTE" ? "≥ " : "≤ ") + multiple(term.threshold)] as [string, string]] : []),
        ...(debt.covenants.length ? [] : [["Loan covenants", covenantsNotAssessed] as [string, string]])],
      r.dscr === null && score.indicators.debtServicing === "healthy" ? "No debt service is due. The coverage tests do not apply." :
        "Both coverage tests affect this pillar. Test a lower rate or a longer repayment term.", "/debt"),
  ];
}

export type RailReading = ReturnType<typeof railReadings>[number];
