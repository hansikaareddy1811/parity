import { changesTerms, ledgerPrincipal, simulateDebt, simulateRefinancing, type CovenantDTO, type DebtScenarioInput } from "./debt";
import {
  calculateRatios, type DistressGrade, type FinancialStatementDTO, type HealthScorecard, type IndicatorStatus, type LoanDTO,
} from "./ratios";
import { dec, round, type Numeric } from "./utils";

/** A statement that has not been verified leaves its fields null, distinct from a reported zero. */
export type PartialStatementDTO = {
  [Field in Exclude<keyof FinancialStatementDTO, "previousNetMarginPct">]: Numeric | null;
};
/** The remaining term is unknown until a verified statement sets the period close. */
export type LedgerLoanDTO = Omit<LoanDTO, "remainingMonths"> & { remainingMonths: number | null };

export type Pillar = keyof HealthScorecard["indicators"];
export type Source = "balance" | "income" | "cash" | "loans";
type Ratio = keyof HealthScorecard["ratios"];

export interface PartialScorecard extends Omit<HealthScorecard, "indicators" | "distressGrade" | "ratios"> {
  indicators: Record<Pillar, IndicatorStatus | null>;
  distressGrade: DistressGrade | null;
  ratios: Record<Ratio, number | null>;
}

/** Records behind each graded pillar. Asset turnover needs revenue and total assets. */
export const pillarSources: Record<Pillar, readonly Source[]> = {
  liquidity: ["balance"],
  solvency: ["balance"],
  profitability: ["income"],
  efficiency: ["income", "balance"],
  cashFlow: ["cash"],
  debtServicing: ["loans", "income", "cash"],
};

const ratioSources: Record<Exclude<Ratio, "dscr">, readonly Source[]> = {
  currentRatio: ["balance"], quickRatio: ["balance"], workingCapital: ["balance"],
  debtToEquity: ["balance"], debtToAssets: ["balance"],
  grossMarginPct: ["income"], operatingMarginPct: ["income"], netMarginPct: ["income"],
  assetTurnover: ["income", "balance"], roaPct: ["income", "balance"], roePct: ["income", "balance"],
  interestCoverage: ["income"],
  operatingCashFlow: ["cash"], freeCashFlow: ["cash"], monthlyCashBurn: ["cash"],
};

function known(s: PartialStatementDTO, ...fields: (keyof PartialStatementDTO)[]) {
  return fields.every(field => s[field] !== null);
}

// The placeholders only let the shared formulas run. Every result that would
// read one is masked before it leaves this module.
function fill(s: PartialStatementDTO, loans: readonly LedgerLoanDTO[]): FinancialStatementDTO {
  return {
    currentAssets: s.currentAssets ?? 0, currentLiabilities: s.currentLiabilities ?? 0, inventory: s.inventory ?? 0,
    totalDebt: s.totalDebt ?? ledgerPrincipal(loans), totalEquity: s.totalEquity ?? 0, totalAssets: s.totalAssets ?? 0,
    revenue: s.revenue ?? 0, costOfGoodsSold: s.costOfGoodsSold ?? 0, ebitda: s.ebitda ?? 0,
    netIncome: s.netIncome ?? 0, interestExpense: s.interestExpense ?? 0,
    operatingCashFlow: s.operatingCashFlow, capex: s.capex ?? 0,
  };
}

// Hide every ratio, pillar and grade that would read an unverified input.
function mask(full: HealthScorecard, s: PartialStatementDTO, hasLoans: boolean): PartialScorecard {
  const verified: Record<Source, boolean> = {
    balance: known(s, "currentAssets", "currentLiabilities", "inventory", "totalDebt", "totalEquity", "totalAssets"),
    income: known(s, "revenue", "costOfGoodsSold", "ebitda", "netIncome", "interestExpense"),
    // Operating cash flow can be unreported in a verified statement. Capex is always required.
    cash: known(s, "capex"),
    loans: hasLoans,
  };
  const has = (sources: readonly Source[]) => sources.every(source => verified[source]);

  const ratios: PartialScorecard["ratios"] = { ...full.ratios };
  for (const key of Object.keys(ratioSources) as (keyof typeof ratioSources)[]) {
    if (!has(ratioSources[key])) ratios[key] = null;
  }
  if (!has(s.operatingCashFlow === null ? ["cash", "income", "loans"] : ["cash", "loans"])) ratios.dscr = null;
  const indicators: PartialScorecard["indicators"] = { ...full.indicators };
  for (const key of Object.keys(pillarSources) as Pillar[]) {
    if (!has(pillarSources[key])) indicators[key] = null;
  }
  return {
    ...full, ratios, indicators,
    distressGrade: Object.values(indicators).includes(null) ? null : full.distressGrade,
    dscrBasis: verified.cash ? full.dscrBasis : "operatingCashFlow",
  };
}

/** Grade only the pillars with verified inputs. Pass null when no loan ledger is verified. */
export function assessHealth(s: PartialStatementDTO, loans: readonly LedgerLoanDTO[] | null): PartialScorecard {
  const ledger = loans ?? [];
  const full = calculateRatios(fill(s, ledger), ledger.map(loan => ({ ...loan, remainingMonths: loan.remainingMonths ?? 0 })));
  return mask(full, s, loans !== null);
}

/** The same grade after a debt plan. It uses the loan ledger, and null means a loan has no remaining term. */
export function projectHealth(s: PartialStatementDTO, loans: readonly LedgerLoanDTO[], scenario: DebtScenarioInput): PartialScorecard | null {
  const dated = datedLoans(loans);
  return dated && mask(simulateRefinancing(dated, [], fill(s, loans), scenario, 0).scorecard, s, true);
}

/** A balance still outstanding at or after maturity means the ledger is out of date. */
export function isMatured(loan: Pick<LedgerLoanDTO, "principalOutstanding" | "remainingMonths">) {
  return loan.remainingMonths === 0 && !dec(loan.principalOutstanding).isZero();
}

/** Rate and tenure changes need a positive remaining term for every facility with a balance. */
export function canRestructure(loans: readonly LedgerLoanDTO[]) {
  return loans.every(loan => dec(loan.principalOutstanding).isZero() || (loan.remainingMonths ?? 0) > 0);
}

/** The ledger with a known term for each facility, or null when any open loan lacks one. */
export function datedLoans<Loan extends LedgerLoanDTO>(loans: readonly Loan[]) {
  return canRestructure(loans) ? loans.map(loan => ({ ...loan, remainingMonths: loan.remainingMonths ?? 0 })) : null;
}

function covenantInputs(s: PartialStatementDTO): Record<CovenantDTO["metric"], boolean> {
  return {
    DSCR: known(s, "capex") && (known(s, "operatingCashFlow") || known(s, "ebitda")),
    DEBT_TO_EQUITY: known(s, "totalEquity"),
    CURRENT_RATIO: known(s, "currentAssets", "currentLiabilities"),
    INTEREST_COVERAGE: known(s, "ebitda", "interestExpense"),
  };
}

/** Configured terms that cannot be tested yet. A missing statement is not a breach. */
export function unassessedCovenants<Term extends CovenantDTO>(covenants: readonly Term[], s: PartialStatementDTO) {
  const inputs = covenantInputs(s);
  return covenants.filter(term => !inputs[term.metric]);
}

/** Exposure and repayments need only the ledger. Ratios stay null until their statement is verified. */
export function simulateAvailableDebt(
  loans: readonly LedgerLoanDTO[], covenants: readonly CovenantDTO[],
  s: PartialStatementDTO, scenario: DebtScenarioInput,
) {
  const ready = canRestructure(loans);
  if (!ready && changesTerms(scenario)) throw new RangeError("Restructuring needs a period close and an unexpired term for each loan");
  // An unchanged loan keeps its contractual repayment, so the baseline never reads this term.
  const terms = loans.map(loan => ({ ...loan, remainingMonths: ready ? loan.remainingMonths ?? 0 : 1 }));
  const inputs = covenantInputs(s);
  const impact = simulateDebt(terms, covenants.filter(term => inputs[term.metric]), fill(s, loans), scenario);
  const mask = (state: typeof impact.before) => ({
    ...state,
    dscr: inputs.DSCR ? state.dscr : null,
    debtToEquity: inputs.DEBT_TO_EQUITY ? state.debtToEquity : null,
    currentRatio: inputs.CURRENT_RATIO ? state.currentRatio : null,
    interestCoverage: inputs.INTEREST_COVERAGE ? state.interestCoverage : null,
  });
  const { afterRelief } = impact;
  return {
    ...impact, before: mask(impact.before), after: mask(impact.after),
    afterRelief: afterRelief && { ...afterRelief, dscr: inputs.DSCR ? afterRelief.dscr : null },
  };
}

/** A schedule that needs renewal counts as incomplete. A debt-free company needs no loan ledger. */
export function profileCompleteness(states: readonly ("verified" | "not_required" | "missing" | "renewal")[]) {
  const completed = states.filter(state => state === "verified" || state === "not_required").length;
  return { completed, total: states.length, pct: round(dec(completed).mul(100).div(states.length).toDecimalPlaces(0)) };
}
