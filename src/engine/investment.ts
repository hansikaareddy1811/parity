import type { ProjectDTO } from "./capital";
import { Decimal, dec, moneyAmount, round, rounded, safeDiv, type MoneyDTO, type Numeric } from "./utils";

/** A project that has not been approved. Amounts share the ledger's currency and scale. */
export interface ProposalDTO {
  id: string;
  name: string;
  initialCapex: Numeric;
  riskScore: number;
  strategicImportance: number;
  /** Operating cash flow before tax for each operating year. The list length is the project's life. */
  cashFlows: readonly Numeric[];
  /** Null or absent uses the company WACC. */
  discountRatePct?: Numeric | null;
  /** Years of construction and ramp-up before the first operating cash flow. */
  rampUpYears?: number;
  /** Sale or residual value at the end of the final year, before tax. */
  terminalValue?: Numeric;
  taxRatePct?: Numeric;
  /** Straight-line share of capex written off each operating year, up to the full cost. */
  depreciationRatePct?: Numeric;
  /** Committed when operations start and recovered in the final year. */
  workingCapital?: Numeric;
}

export interface ProposalYear {
  year: number;
  operatingCash: MoneyDTO;
  depreciation: MoneyDTO;
  tax: MoneyDTO;
  net: MoneyDTO;
  cumulative: MoneyDTO;
}

export interface ProposalEvaluation {
  id: string;
  name: string;
  riskScore: number;
  strategicImportance: number;
  capex: MoneyDTO;
  workingCapital: MoneyDTO;
  /** Capex plus working capital. The whole commitment draws on the budget. */
  capitalRequired: MoneyDTO;
  discountRatePct: number;
  usesCompanyWacc: boolean;
  lifeYears: number;
  rampUpYears: number;
  npv: number;
  irrPct: number | null;
  roiPct: number | null;
  roicPct: number | null;
  /** Years from today until the cumulative cash flow stays positive. Null when it never does. */
  paybackYears: number | null;
  discountedPaybackYears: number | null;
  schedule: ProposalYear[];
}

const MAX_LIFE = 30;
const MAX_RAMP_UP = 10;

function bounded(value: Numeric, label: string, maximum: Numeric = Infinity): Decimal {
  const amount = dec(value);
  if (amount.lt(0) || amount.gt(maximum)) throw new RangeError(label + " is outside the allowed range");
  return amount;
}

function growthFactor(ratePct: Numeric): Decimal {
  const growth = dec(ratePct).div(100).plus(1);
  if (growth.lte(0)) throw new RangeError("Discount rate must exceed -100%");
  return growth;
}

/** Discount the accumulated balance once, so repeated division cannot change the sign at break-even. */
export function presentValue(flows: readonly Decimal[], ratePct: Numeric): Decimal {
  const growth = growthFactor(ratePct);
  const balance = flows.reduce((sum, flow) => sum.mul(growth).plus(flow), dec(0));
  return balance.div(growth.pow(flows.length - 1));
}

/**
 * A rate of return exists and is unique when an outlay is followed by receipts with a single change of sign.
 * Any other pattern has none or several, so it stays null.
 */
function internalRate(flows: readonly Decimal[]): Decimal | null {
  const dated = flows.slice(flows.findIndex(flow => !flow.isZero()));
  const signs = dated.filter(flow => !flow.isZero()).map(flow => flow.isNegative());
  if (!signs[0] || signs.filter((sign, i) => i > 0 && sign !== signs[i - 1]).length !== 1) return null;

  // Find q = 1 / (1 + rate) where the discounted sum crosses zero. It is negative at zero and positive for a large q.
  const value = (q: Decimal) => dated.reduceRight((sum, flow) => sum.mul(q).plus(flow), dec(0));
  let low = dec(0);
  let high = dec(1);
  while (value(high).lt(0)) {
    low = high;
    high = high.mul(2);
  }
  for (let step = 0; step < 80; step++) {
    const middle = low.plus(high).div(2);
    if (value(middle).lt(0)) low = middle;
    else high = middle;
  }
  return dec(1).div(high).minus(1).mul(100);
}

/** The point after which the running balance stays at or above zero, interpolated within its year. */
function payback(flows: readonly Decimal[], growth: Decimal): Decimal | null {
  let balance = dec(0);
  let reached: Decimal | null = dec(0);
  flows.forEach((flow, year) => {
    const opening = balance.mul(growth);
    balance = opening.plus(flow);
    if (balance.lt(0)) reached = null;
    else if (opening.lt(0)) reached = dec(year - 1).plus(opening.neg().div(flow));
  });
  return reached;
}

/** Year-by-year cash after tax. Losses carry forward within the project and never earn a refund. */
function project(proposal: ProposalDTO) {
  const { cashFlows, rampUpYears = 0 } = proposal;
  if (!cashFlows.length || cashFlows.length > MAX_LIFE) throw new RangeError("Enter 1 to 30 years of operating cash flow");
  if (!Number.isInteger(rampUpYears) || rampUpYears < 0 || rampUpYears > MAX_RAMP_UP) {
    throw new RangeError("Construction must take 0 to 10 whole years");
  }
  const capex = bounded(proposal.initialCapex, "Initial capex");
  const workingCapital = bounded(proposal.workingCapital ?? 0, "Working capital");
  const terminal = bounded(proposal.terminalValue ?? 0, "Terminal value");
  const taxRate = bounded(proposal.taxRatePct ?? 0, "Tax rate", 100).div(100);
  const allowance = capex.mul(bounded(proposal.depreciationRatePct ?? 0, "Depreciation rate", 100)).div(100);

  const flows = Array.from({ length: rampUpYears + cashFlows.length + 1 }, () => dec(0));
  const rows = flows.map(() => ({ operatingCash: dec(0), depreciation: dec(0), tax: dec(0) }));
  flows[0] = capex.neg();
  flows[rampUpYears] = flows[rampUpYears]!.minus(workingCapital);

  let book = capex;
  let losses = dec(0);
  let operatingProfit = dec(0);
  cashFlows.forEach((cash, index) => {
    const year = rampUpYears + index + 1;
    const operatingCash = dec(cash);
    const depreciation = Decimal.min(allowance, book);
    book = book.minus(depreciation);
    const taxable = operatingCash.minus(depreciation).minus(losses);
    losses = Decimal.max(0, taxable.neg());
    let tax = Decimal.max(0, taxable).mul(taxRate);
    operatingProfit = operatingProfit.plus(operatingCash).minus(depreciation).minus(tax);
    let recovered = dec(0);
    if (index === cashFlows.length - 1) {
      // A sale above or below the undepreciated cost adjusts the final year's taxable income.
      tax = Decimal.max(0, taxable.plus(terminal).minus(book)).mul(taxRate);
      recovered = terminal.plus(workingCapital);
    }
    flows[year] = operatingCash.minus(tax).plus(recovered);
    rows[year] = { operatingCash, depreciation, tax };
  });
  return { capex, workingCapital, capital: capex.plus(workingCapital), flows, rows, operatingProfit };
}

/** Exact amounts for the allocation planner, beside the rounded evaluation. */
export function valueProposal(proposal: ProposalDTO, companyWaccPct: Numeric) {
  const { capex, workingCapital, capital, flows, rows, operatingProfit } = project(proposal);
  const usesCompanyWacc = proposal.discountRatePct == null;
  const ratePct = dec(proposal.discountRatePct ?? companyWaccPct);
  const npv = presentValue(flows, ratePct);
  const total = flows.reduce((sum, flow) => sum.plus(flow), dec(0));
  let cumulative = dec(0);
  const evaluation: ProposalEvaluation = {
    id: proposal.id, name: proposal.name, riskScore: proposal.riskScore, strategicImportance: proposal.strategicImportance,
    capex: moneyAmount(capex), workingCapital: moneyAmount(workingCapital), capitalRequired: moneyAmount(capital),
    discountRatePct: round(ratePct, 4), usesCompanyWacc,
    lifeYears: proposal.cashFlows.length, rampUpYears: proposal.rampUpYears ?? 0,
    npv: round(npv), irrPct: rounded(internalRate(flows)),
    // The same definitions as the five-year ledger model, applied to the project's own life.
    roiPct: rounded(safeDiv(total.mul(100), capital)),
    roicPct: rounded(safeDiv(operatingProfit.div(proposal.cashFlows.length).mul(100), capital)),
    paybackYears: rounded(payback(flows, dec(1)), 2),
    discountedPaybackYears: rounded(payback(flows, growthFactor(ratePct)), 2),
    schedule: flows.map((flow, year) => {
      cumulative = cumulative.plus(flow);
      const { operatingCash, depreciation, tax } = rows[year]!;
      return {
        year, operatingCash: moneyAmount(operatingCash), depreciation: moneyAmount(depreciation), tax: moneyAmount(tax),
        net: moneyAmount(flow), cumulative: moneyAmount(cumulative),
      };
    }),
  };
  return { evaluation, flows, capex, workingCapital, capital, npv };
}

export function evaluateProposal(proposal: ProposalDTO, companyWaccPct: Numeric = 12): ProposalEvaluation {
  return valueProposal(proposal, companyWaccPct).evaluation;
}

const LEDGER_YEARS = 5;

/** The ledger's five-year model: the whole commitment today and five equal receipts. Null means beyond that horizon. */
export function ledgerPayback(row: Pick<ProjectDTO, "initialInvestment" | "additionalCapital" | "remainingCapex" | "annualRevenue" | "operatingCosts">,
  companyWaccPct: Numeric = 12) {
  const annual = dec(row.annualRevenue).minus(row.operatingCosts);
  const flows = [
    dec(row.initialInvestment).plus(row.additionalCapital).plus(row.remainingCapex).neg(),
    ...Array.from({ length: LEDGER_YEARS }, () => annual),
  ];
  return {
    paybackYears: rounded(payback(flows, dec(1)), 2),
    discountedPaybackYears: rounded(payback(flows, growthFactor(companyWaccPct)), 2),
  };
}
