import { randomUUID } from "node:crypto";
import { simulateAvailableDebt, unassessedCovenants } from "@/engine/partial";
import { simulateSurvival } from "@/engine/survival";
import { money } from "@/lib/format";
import type { Workspace } from "@/lib/workspace";

type Field = keyof Workspace["statement"];
type Citation = { label: string; detail: string; field: string; value: string };
type Claim = {
  id: string;
  template: "statement" | "ratio" | "diagnosis" | "forecast" | "project" | "loan" | "covenant";
  answer: string;
  evidence: Citation[];
};

const labels: Record<Field, string> = {
  currentAssets: "Current assets", currentLiabilities: "Current liabilities",
  inventory: "Inventory", totalDebt: "Total debt", totalEquity: "Total equity",
  totalAssets: "Total assets", revenue: "Revenue", costOfGoodsSold: "Cost of goods sold",
  ebitda: "EBITDA", netIncome: "Net income", interestExpense: "Interest expense",
  operatingCashFlow: "Operating cash flow", capex: "Capital expenditure",
};
const synonyms: Partial<Record<Field, RegExp>> = {
  totalDebt: /\b(?:borrowings|outstanding debt|how much (?:do we owe|debt)|debt balance)\b/,
  revenue: /\bsales\b/, netIncome: /\bnet profit\b/,
  operatingCashFlow: /\bocf\b/, capex: /\bcapex\b/, costOfGoodsSold: /\bcogs\b/,
};
const titles = {
  cash_flow: "Cash flow statement", balance_sheet: "Balance sheet", income_statement: "Income statement",
};
const clean = (text: string) => text.replace(/[\r\n[\]]+/g, " ").trim();
const cr = (value: string | number) => money(value) + " Cr";
const readable = (id: string) => id.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

// A broad ledger question may refer to all rows. An unresolved name must never
// fall back to that same broad set, even if a provider picks the first claim.
const ledgerTerms = new Set([
  "a an the and or & s at by for from of on in to with under across between as per about against vs versus",
  "i we my our me us you it its is are was were do does did has have had can should could would will need needs",
  "what which when where how why who much many please tell show give get list compare explain summarize",
  "summary breakdown details overview exposure detail about currently right now finance financial verified",
  "all each every any both these those this that current verified consolidated annual monthly total outstanding",
  "loan loans lender lenders facility facilities bank banks debt principal balance balances amount amounts due",
  "interest rate rates payment payments repayment repayments service maturity maturities maturing mature matures date dates",
  "pay owe owed covenant covenants breached breach breaches violated risk status dscr ratio coverage limit limits",
  "project projects portfolio investment investments capital ledger npv irr roic wacc cash value net present return",
  "returns internal review continue exit exits exiting proceeds divest sell free freed release liquidation selected decisions",
  "priority prioritize urgent immediate attention action first next potential generate generated unlock unlocked",
  "performing underperforming profitable positive negative highest lowest best worst recommend recommended",
].join(" ").split(" "));
const words = (text: string) => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+|[&+]/gu) ?? []).join(" ");

function ledgerScope(data: Workspace, query: string, maturity?: string) {
  let remaining = " " + words(query) + " ";
  const lenders = data.loans.map((loan) => words(loan.lenderName));
  const projects = data.projects.map((project) => words(project.name));
  const labels = new Set([...lenders, ...projects].filter((name) => name && remaining.includes(" " + name + " ")));
  const matches = new Set<string>();
  // Consume complete names longest first. "Harbor North" must not select "Harbor".
  for (const name of [...labels].sort((a, b) => b.length - a.length)) {
    const token = " " + name + " ";
    if (!remaining.includes(token)) continue;
    matches.add(name);
    remaining = remaining.replaceAll(token, " ");
  }
  const loanRequest = /\b(?:loans?|lenders?|interest rates?|repayments?|maturit(?:y|ies)|principal|covenants?|breach\w*)\b/.test(remaining);
  const projectRequest = /\b(?:projects?|npv|irr|exit\w*|divest\w*|portfolio)\b/.test(remaining);
  if (loanRequest || projectRequest || matches.size || maturity) {
    const terms = remaining.replace(/\b(?:fy\s*(?:20)?|20)\d{2}\b/g, " ").split(" ");
    if (terms.some((term) => term && !ledgerTerms.has(term))) return null;
  }
  // A project and lender may share a name. Require the intended ledger in that case.
  const loanIds = new Set(data.loans.filter((loan, i) => (!matches.size || matches.has(lenders[i]!))
    && (!maturity || loan.maturityDate === maturity)).map((loan) => loan.id));
  const projectIds = new Set(data.projects.filter((_, i) => matches.has(projects[i]!)).map((p) => p.id));
  const named = matches.size > 0 || !!maturity;
  if (named) {
    if ((loanRequest || maturity) && !loanIds.size) return null;
    if (projectRequest && !projectIds.size) return null;
    if (loanIds.size && projectIds.size) {
      if (!loanRequest && !projectRequest) return null;
      if (!loanRequest) loanIds.clear();
      if (!projectRequest) projectIds.clear();
    }
  }
  return { loanRequest, projectRequest, named, loanIds, projectIds };
}

// Only complete claims enter the snapshot. The server keeps the corresponding
// document names, cell locations and record IDs out of model requests.
export function buildClaims(data: Workspace, question: string): Claim[] {
  const { company, periodLabel, statement, scorecard, loans, survival } = data;
  // Strip only dates explicitly attached to a maturity. The year in a fiscal
  // qualifier still has to match, and the date must identify a verified facility.
  const dates = new Set<string>();
  const query = question.normalize("NFKC").toLowerCase().replace(
    /\b(?:matur(?:ing|es?|ity(?:\s+date)?)|due)(?:\s+(?:on|is|of))?[:\s]+(\d{4}-\d{2}-\d{2})\b/g,
    (_, date: string) => { dates.add(date); return "maturity"; },
  ).replace(/[-_]/g, " ");
  const years = query.match(/\b(?:fy\s*(?:20)?|20)\d{2}\b/g) ?? [];
  if (/\b(?:standalone|previous year|last year|next year|quarterly|q[1-4])\b/.test(query)
    || years.some((year) => !periodLabel?.endsWith(year.slice(-2)))) return [];

  const statements = data.financialStatements.filter((row) => row.isVerified && row.companyId === company.id
    && row.periodLabel === periodLabel && row.lineItemsJson?.scope === "consolidated"
    && row.lineItemsJson.periodEnd === data.periodEnd && row.lineItemsJson.unit === company.currency + " crore");
  if (loans.some((loan) => !loan.isVerified || loan.companyId !== company.id)
    || data.projects.some((project) => !project.isVerified || project.companyId !== company.id)
    || (survival && survival.companyId !== company.id)) return [];
  if (dates.size > 1) return [];
  const scope = ledgerScope(data, query, [...dates][0]);
  if (!scope) return [];

  const claims: Claim[] = [];
  const batch = randomUUID().slice(0, 8);
  function add(template: Claim["template"], answer: string, evidence: (Citation | null)[]) {
    if (scope?.named && !["loan", "project", "covenant"].includes(template)) return;
    if (!evidence.length || !evidence.every((item) => item !== null)) return;
    const balance = statements.find((row) => row.statementType === "balance_sheet");
    if (balance && (ledgerGoverns || data.sources[balance.id]?.totalDebt?.fileName === "Verified loan ledger")
      && evidence.some((item) => item.field === "totalDebt")) {
      for (const loan of loans) {
        evidence.push(cite(loan.id, "Loan Ledger - " + clean(loan.lenderName),
          "principalOutstanding", cr(loan.principalOutstanding)));
      }
    }
    claims.push({ id: batch + "-" + claims.length, template, answer, evidence });
  }
  function cite(id: string, title: string, field: string, value: string): Citation {
    const entry = data.sources[id]?.[field];
    const where = entry
      ? clean(entry.fileName) + " · " + clean(entry.location) + (entry.corrected ? " · Reviewer correction" : "")
      : company.isDemo ? "Synthetic demo" : "Confirmed ledger";
    return {
      field, value,
      label: title + " · " + readable(field),
      detail: where + " · " + (periodLabel ?? "Period not verified") + " · " + value,
    };
  }
  const { debtPosition } = data;
  const ledgerGoverns = debtPosition.status === "explained" && debtPosition.governs === "loan_ledger";
  function source(field: Field) {
    // A reviewer can select the ledger total. Cite each loan instead of a balance sheet cell that differs.
    if (field === "totalDebt" && ledgerGoverns) {
      return cite("ledger", "Loan Ledger", field, cr(statement.totalDebt!));
    }
    const value = statement[field];
    const row = statements.find((r) =>
      (field === "costOfGoodsSold" ? r.lineItemsJson?.costOfGoodsSold : r[field]) === value);
    return !row || value === null ? null : cite(row.id, titles[row.statementType], field, cr(value));
  }
  for (const key of Object.keys(labels) as Field[]) {
    const value = statement[key];
    if (value !== null && (query.includes(labels[key].toLowerCase()) || synonyms[key]?.test(query))) {
      const gap = key === "totalDebt" && ["required", "explained"].includes(debtPosition.status)
        ? " The balance sheet reports " + cr(debtPosition.balanceSheetDebt!) + " and the verified loan ledger totals "
          + cr(debtPosition.loanLedgerDebt!) + ", a difference of " + cr(debtPosition.unreconciledDebtDifference!) + "." : "";
      add("statement", labels[key] + " was " + cr(value) + "." + gap, [source(key)]);
    }
  }
  for (const [field, label, match] of [
    ["cashAndEquivalents", "Cash and equivalents", /cash balance|cash on hand|cash and equivalents|how much cash/],
    ["accountsReceivable", "Accounts receivable", /receivables?|\bar\b/],
    ["accountsPayable", "Accounts payable", /payables?|\bap\b/],
  ] as const) {
    const row = statements.find((r) => r.statementType === "balance_sheet");
    if (row && row[field] !== null && match.test(query)) {
      const value = cr(row[field]);
      add("statement", label + " were " + value + ".", [cite(row.id, titles.balance_sheet, field, value)]);
    }
  }

  const payments = loans.map((l) =>
    cite(l.id, "Loan Ledger - " + clean(l.lenderName), "monthlyRepayment", cr(l.monthlyRepayment)));
  const usingOCF = scorecard.dscrBasis === "operatingCashFlow";
  const dscrFormula = (usingOCF ? "Operating cash flow" : "(EBITDA − capex)")
    + " ÷ (sum of monthly loan repayments × 12)";
  const dscrInputs = [...(usingOCF ? [source("operatingCashFlow")] : [source("ebitda"), source("capex")]), ...payments];
  const covenantBasis = {
    DSCR: { label: "DSCR", formula: dscrFormula, sources: dscrInputs },
    CURRENT_RATIO: { label: "Current ratio", formula: "Current assets ÷ current liabilities",
      sources: [source("currentAssets"), source("currentLiabilities")] },
    DEBT_TO_EQUITY: { label: "Debt to equity", formula: "Total debt ÷ total equity",
      sources: [source("totalDebt"), source("totalEquity")] },
    INTEREST_COVERAGE: { label: "Interest coverage", formula: "EBITDA ÷ interest expense",
      sources: [source("ebitda"), source("interestExpense")] },
  };
  const ratios = scorecard.ratios;
  for (const [match, value, basis] of [
    [/\bdscr\b|debt service coverage/, ratios.dscr, covenantBasis.DSCR],
    [/current ratio|liquidity/, ratios.currentRatio, covenantBasis.CURRENT_RATIO],
    [/debt (?:to )?equity|leverage|solvency|d\/e/, ratios.debtToEquity, covenantBasis.DEBT_TO_EQUITY],
    [/interest cover/, ratios.interestCoverage, covenantBasis.INTEREST_COVERAGE],
  ] as const) {
    if (match.test(query) && value !== null) {
      add("ratio", basis.label + " was " + value + "×. " + basis.formula + ".", basis.sources);
    }
  }
  for (const [match, value, label, unit, formula, fields] of [
    [/quick ratio/, ratios.quickRatio, "Quick ratio", "×", "(Current assets − inventory) ÷ current liabilities", ["currentAssets", "inventory", "currentLiabilities"]],
    [/working capital/, ratios.workingCapital, "Working capital", "Cr", "Current assets − current liabilities", ["currentAssets", "currentLiabilities"]],
    [/gross margin/, ratios.grossMarginPct, "Gross margin", "%", "(Revenue − cost of goods sold) ÷ revenue × 100", ["revenue", "costOfGoodsSold"]],
    [/net margin|profit margin|profitability/, ratios.netMarginPct, "Net margin", "%", "Net income ÷ revenue × 100", ["netIncome", "revenue"]],
    [/operating margin|ebitda margin/, ratios.operatingMarginPct, "Operating margin", "%", "EBITDA ÷ revenue × 100", ["ebitda", "revenue"]],
    [/debt (?:to )?assets/, ratios.debtToAssets, "Debt to assets", "×", "Total debt ÷ total assets", ["totalDebt", "totalAssets"]],
    [/asset turnover|efficiency/, ratios.assetTurnover, "Asset turnover", "×", "Revenue ÷ total assets", ["revenue", "totalAssets"]],
    [/return on assets|\broa\b/, ratios.roaPct, "Return on assets", "%", "Net income ÷ total assets × 100", ["netIncome", "totalAssets"]],
    [/return on equity|\broe\b/, ratios.roePct, "Return on equity", "%", "Net income ÷ total equity × 100", ["netIncome", "totalEquity"]],
    [/free cash flow|\bfcf\b/, ratios.freeCashFlow, "Free cash flow", "Cr", "Operating cash flow − capex", ["operatingCashFlow", "capex"]],
    [/cash burn/, ratios.monthlyCashBurn, "Monthly cash burn", "Cr", "Annual free cash deficit ÷ 12, floored at zero", ["operatingCashFlow", "capex"]],
  ] as const) {
    if (match.test(query) && value !== null) {
      add("ratio", label + " was " + (unit === "Cr" ? cr(value) : value + unit) + ". " + formula + ".", fields.map(source));
    }
  }

  if (scorecard.distressGrade && /grade|distress|health|red flags?/.test(query)) {
    const bands = Object.entries(scorecard.indicators).map(([name, status]) => readable(name) + " " + status);
    const fields: Field[] = ["currentAssets", "currentLiabilities", "totalDebt", "totalEquity", "netIncome", "revenue",
      "totalAssets", "ebitda", "interestExpense", "capex"];
    if (usingOCF) fields.push("operatingCashFlow");
    add("diagnosis", "Distress grade " + scorecard.distressGrade + ". The six indicators are "
      + bands.join(", ") + ". The engine grades their combined penalties (healthy 0, watch 1, distressed 2).",
      [...fields.map(source), ...payments]);
  }
  if (survival && /runway|cash shortage|run out|day zero|liquidity|survival|shortfall|\d+ week|starting cash/.test(query)) {
    const result = simulateSurvival(survival, {
      revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0,
    });
    const depletion = result.dayZeroWeek === null ? "no shortfall in " + result.weeks.length + " weeks" : "first shortfall in week " + result.dayZeroWeek;
    add("forecast", "Baseline projection with no stress adjustments, " + depletion + ". Opening cash is "
      + cr(survival.startingCash) + ". Weekly close equals opening cash plus receipts less operating outflows and debt service.",
      [cite(survival.id, "Survival plan", "startingCash", cr(survival.startingCash)),
        cite(survival.id, "Survival plan", "weeklyScheduleJson", "Weeks 1–" + result.weeks.length + " from "
          + survival.weeklyScheduleJson[0]!.weekStart + " · receipts, operating outflows and debt service in Cr")]);
  }

  if (!/covenant|breach/.test(query) && (scope.loanRequest || scope.named)) {
    for (const loan of loans) {
      if (!scope.loanIds.has(loan.id)) continue;
      const lender = clean(loan.lenderName);
      const title = "Loan Ledger - " + lender;
      add("loan", lender + " had " + cr(loan.principalOutstanding) + " outstanding at " + loan.interestRatePct
        + "%, with a monthly payment of " + cr(loan.monthlyRepayment) + " and maturity on " + loan.maturityDate + ".", [
        cite(loan.id, title, "principalOutstanding", cr(loan.principalOutstanding)),
        cite(loan.id, title, "interestRatePct", loan.interestRatePct + "%"),
        cite(loan.id, title, "monthlyRepayment", cr(loan.monthlyRepayment)),
        cite(loan.id, title, "maturityDate", loan.maturityDate),
      ]);
    }
  }
  if (/debt service|loan (?:payments|repayments)|covenant|breach/.test(query)) {
    const debt = simulateAvailableDebt(loans, data.covenants, statement,
      { rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0 });
    if (/debt service(?! coverage)|loan (?:payments|repayments)/.test(query) && !scope.named) {
      add("loan", "Monthly debt service totals " + cr(debt.before.monthlyDebtService)
        + " across the verified repayments. Annual debt service is the monthly total × 12, or "
        + cr(debt.before.annualDebtService) + ".", payments);
    }
    const evidence = new Set<Citation | null>();
    const lines: string[] = [];
    // Tests follow the order of the terms whose inputs are verified.
    const pending = unassessedCovenants(data.covenants, statement);
    const terms = data.covenants.filter(row => !pending.includes(row));
    for (const [index, test] of debt.covenants.entries()) {
      if (!scope.loanIds.has(test.loanId)) continue;
      const { label, formula, sources } = covenantBasis[test.metric];
      const lender = clean(test.loanName);
      const limit = (test.operator === "GTE" ? "≥ " : "≤ ") + test.threshold + "×";
      const value = test.beforeValue === null ? "unavailable, review required" : test.beforeValue + "×";
      lines.push(lender + " · " + label + " (" + formula + ") " + value + " against " + limit + " · " + test.beforeStatus);
      evidence.add(cite(terms[index]!.id, "Covenants - " + lender, "thresholdValue", label + " " + limit));
      sources.forEach((item) => evidence.add(item));
    }
    if (/covenant|breach/.test(query)) add("covenant", "Baseline tests\n" + lines.join("\n"), [...evidence]);
  }

  if (scope.projectRequest || scope.projectIds.size) {
    const { portfolio } = data;
    const rows = scope.named ? portfolio.projects.filter((p) => scope.projectIds.has(p.id)) : portfolio.projects;
    const evidence = [];
    const summaries = [];
    for (const row of rows) {
      const project = data.projects.find((item) => item.id === row.id);
      if (!project) continue;
      const title = "Project Ledger - " + clean(row.name);
      for (const key of ["annualRevenue", "operatingCosts", "initialInvestment", "additionalCapital", "remainingCapex", "liquidationValue"] as const) {
        evidence.push(cite(row.id, title, key, cr(project[key])));
      }
      evidence.push(cite(row.id, title, "strategicImportance", project.strategicImportance + "/10"));
      evidence.push(cite(row.id, title, "decision", row.decision));
      summaries.push(clean(row.name) + " · " + row.verdict + " (selected " + row.decision + "). NPV "
        + cr(row.npv) + ", IRR " + (row.irrPct === null ? "unavailable" : row.irrPct + "%")
        + ", exit value " + cr(row.liquidationValue) + ".");
    }
    add("project", "Engine recommendations at " + portfolio.companyWaccPct + "% WACC\n"
      + summaries.join("\n") + "\nNPV discounts five years of revenue less costs, then deducts the investment and remaining capex. "
      + "IRR is the rate that makes NPV zero. The engine also considers strategic importance."
      + (scope.named ? "" : " Selected exit proceeds sum to " + cr(portfolio.freedCashFromExits) + "."), evidence);
  }
  return claims;
}

export type Claims = ReturnType<typeof buildClaims>;
