import type { ProjectEvaluation } from "./capital";
import type { LedgerLoanDTO, PartialScorecard } from "./partial";

export interface RedFlag {
  id: string;
  severity: "critical" | "warning";
  problem: string;
  evidence: string;
  impact: string;
  action: string;
  targetModule: "survival" | "capital" | "debt";
}

function multiple(value: number | null) {
  return value === null ? "unavailable" : `${value}×`;
}

/** The indicator bands encode the triggers before DTO rounding. Preserve order within severity. */
export function detectRedFlags(
  scorecard: PartialScorecard, projects: readonly ProjectEvaluation[], loans: readonly LedgerLoanDTO[],
): RedFlag[] {
  const { ratios: r, indicators } = scorecard;
  const flags: RedFlag[] = [];
  if (indicators.liquidity === "distressed") {
    flags.push({
      id: "liquidity-crunch", severity: "critical", problem: "Liquidity Crunch",
      evidence: `Current ratio ${multiple(r.currentRatio)} against a 1.0× floor. Working capital ${r.workingCapital}.`,
      impact: "Current assets fall short of obligations due within the year.",
      action: "Test faster collections and inventory sales in the 13-week plan.",
      targetModule: "survival",
    });
  }
  if (indicators.debtServicing === "distressed") {
    flags.push({
      id: "debt-service-stress", severity: "critical", problem: "Debt Service Stress",
      evidence: `DSCR ${multiple(r.dscr)} against 1.25× and interest coverage ${multiple(r.interestCoverage)} against 1.5× across ${loans.length} loans.`,
      impact: "A decline in receipts could leave scheduled payments unfunded.",
      action: "Compare rate cuts and longer repayment terms in the Debt Lab.",
      targetModule: "debt",
    });
  }
  if (indicators.cashFlow === "distressed") {
    flags.push({
      id: "negative-operating-cash-flow", severity: "critical", problem: "Negative Operating Cash Flow",
      evidence: `Operating cash flow ${r.operatingCashFlow} for the reporting period.`,
      impact: "Operations consume cash before capital spending and loan repayments.",
      action: "Stress-test receipts and prioritize the earliest cash shortfall.",
      targetModule: "survival",
    });
  }
  if (indicators.solvency === "distressed") {
    const nonpositive = r.debtToEquity === null;
    flags.push({
      id: "excessive-borrowing", severity: nonpositive ? "critical" : "warning",
      problem: nonpositive ? "Nonpositive Equity" : "Excessive Borrowing",
      evidence: nonpositive
        ? "Equity is zero or negative. Debt-to-equity is unavailable."
        : `Debt-to-equity ${multiple(r.debtToEquity)} against a 2.5× ceiling.`,
      impact: "The equity buffer offers limited protection against further losses.",
      action: "Model a principal reduction starting with the highest-rate loan.",
      targetModule: "debt",
    });
  }
  const loss = indicators.profitability === "distressed";
  if (loss || scorecard.marginDeclined) {
    flags.push({
      id: "net-margin", severity: "warning",
      problem: loss ? "Negative Net Margin" : "Declining Net Margin",
      evidence: scorecard.marginDeclined
        ? `Net margin fell from ${scorecard.previousNetMarginPct}% to ${r.netMarginPct}%.`
        : `Net margin ${r.netMarginPct}% against break-even at 0%.`,
      impact: "Lower earnings reduce the funds available for reinvestment.",
      action: "Review project returns and remaining capital commitments.",
      targetModule: "capital",
    });
  }
  const exits = projects.filter((project) => project.verdict === "exit");
  if (exits.length) {
    flags.push({
      id: "underperforming-capital", severity: "warning", problem: "Underperforming Capital",
      evidence: exits.map((p) => `${p.name} (NPV ${p.npv})`).join(", "),
      impact: "Continued investment in these projects could erode portfolio value.",
      action: "Compare liquidation proceeds with the cost of continuing each project.",
      targetModule: "capital",
    });
  }
  return flags;
}
