import { Decimal, dec, moneyAmount, round, rounded, safeDiv, type MoneyDTO, type Numeric } from "./utils";

export interface ProjectDTO {
  id: string;
  name: string;
  initialInvestment: Numeric;
  additionalCapital: Numeric;
  annualRevenue: Numeric;
  operatingCosts: Numeric;
  remainingCapex: Numeric;
  expectedReturnPct: Numeric;
  actualReturnPct: Numeric;
  liquidationValue: Numeric;
  riskScore: number;
  strategicImportance: number;
  decision: "continue" | "review" | "exit";
  // Supply both figures for the same operating period when the ledger discloses them.
  operatingReturn?: { nopat: Numeric; averageInvestedCapital: Numeric };
}

export interface ProjectEvaluation {
  id: string;
  name: string;
  performing: boolean;
  totalInvested: number;
  annualNetCashFlow: number;
  remainingCapex: number;
  expectedReturnPct: number;
  actualReturnPct: number;
  liquidationValue: MoneyDTO;
  riskScore: number;
  strategicImportance: number;
  decision: ProjectDTO["decision"];
  roiPct: number | null;
  roicPct: number | null;
  roicBasis: "nopat" | "preTaxCashProxy";
  npv: number;
  irrPct: number | null;
  verdict: ProjectDTO["decision"];
}

export interface PortfolioSummary {
  totalInvested: number;
  companyWaccPct: number;
  performingCount: number;
  underperformingCount: number;
  freedCashFromExits: MoneyDTO;
  projects: ProjectEvaluation[];
}

const YEARS = 5;

// One outlay today and five equal year-end receipts. Discount the accumulated
// balance once so repeated division cannot change the sign at break-even.
function netPresentValue(outlay: Decimal, annual: Decimal, growth: Decimal) {
  let balance = outlay.neg();
  for (let year = 1; year <= YEARS; year++) {
    balance = balance.mul(growth).plus(annual);
  }
  return balance.div(growth.pow(YEARS));
}

function internalRatePct(outlay: Decimal, annual: Decimal): Decimal | null {
  if (outlay.isZero() || annual.lte(0)) return null;

  // Solve q + q² + ... + q⁵ = outlay / annual, where q = 1 / (1 + IRR).
  // The polynomial is increasing and convex for q > 0. Starting at an upper
  // bound keeps Newton steps positive and the derivative at least one.
  const target = outlay.div(annual);
  let q = Decimal.min(target, target.pow(dec(1).div(YEARS)));
  const tolerance = target.mul("1e-32");
  let result: Decimal | null = null;
  for (let iteration = 0; iteration < 100; iteration++) {
    let sum = dec(0);
    let derivative = dec(0);
    for (let year = 1; year <= YEARS; year++) {
      derivative = derivative.mul(q).plus(sum).plus(1);
      sum = sum.plus(1).mul(q);
    }
    const residual = sum.minus(target);
    if (residual.abs().lte(tolerance)) {
      result = dec(1).div(q).minus(1).mul(100);
      break;
    }
    q = q.minus(residual.div(derivative));
  }
  return result;
}

export function evaluatePortfolio(
  projects: readonly ProjectDTO[],
  companyWaccPct: Numeric = 12,
): PortfolioSummary {
  const wacc = dec(companyWaccPct);
  const growth = wacc.div(100).plus(1);
  if (growth.lte(0)) throw new RangeError("WACC must exceed -100%");

  const ids = new Set<string>();
  let total = dec(0);
  let released = dec(0);
  let performingCount = 0;
  let underperformingCount = 0;

  const evaluations = projects.map((project): ProjectEvaluation => {
    if (ids.has(project.id)) throw new Error(`Duplicate project ID: ${project.id}`);
    ids.add(project.id);
    const initial = dec(project.initialInvestment);
    const additional = dec(project.additionalCapital);
    const capex = dec(project.remainingCapex);
    const proceeds = dec(project.liquidationValue);
    if (Decimal.min(initial, additional, capex, proceeds).lt(0)) {
      throw new RangeError("Investment, capex and liquidation value must be nonnegative");
    }

    const invested = initial.plus(additional);
    const outlay = invested.plus(capex);
    const annual = dec(project.annualRevenue).minus(dec(project.operatingCosts));
    const expected = dec(project.expectedReturnPct);
    const actual = dec(project.actualReturnPct);
    const basis = project.operatingReturn;
    const roic = basis
      ? safeDiv(dec(basis.nopat).mul(100), basis.averageInvestedCapital)
      : safeDiv(annual.mul(100), invested);
    const npv = netPresentValue(outlay, annual, growth);
    const irr = internalRatePct(outlay, annual);
    let verdict: ProjectEvaluation["verdict"] = "review";
    if (irr?.gt(wacc) && npv.gt(0)) verdict = "continue";
    else if (npv.lt(0) && project.strategicImportance <= 5) verdict = "exit";

    total = total.plus(invested);
    const performing = actual.gte(expected);
    if (performing) performingCount++;
    else underperformingCount++;
    // A recommendation is never a liquidation instruction.
    if (project.decision === "exit") released = released.plus(proceeds);

    return {
      id: project.id,
      name: project.name,
      performing,
      totalInvested: round(invested),
      annualNetCashFlow: round(annual),
      remainingCapex: round(capex),
      expectedReturnPct: round(expected, 4),
      actualReturnPct: round(actual, 4),
      liquidationValue: moneyAmount(proceeds),
      riskScore: project.riskScore,
      strategicImportance: project.strategicImportance,
      decision: project.decision,
      // ROI is undiscounted net gain over five years on the whole commitment.
      roiPct: rounded(safeDiv(annual.mul(YEARS).minus(outlay).mul(100), outlay)),
      roicPct: rounded(roic),
      roicBasis: basis ? "nopat" : "preTaxCashProxy",
      npv: round(npv),
      irrPct: rounded(irr),
      verdict,
    };
  });

  return {
    totalInvested: round(total),
    companyWaccPct: round(wacc, 4),
    performingCount,
    underperformingCount,
    freedCashFromExits: moneyAmount(released),
    projects: evaluations,
  };
}
