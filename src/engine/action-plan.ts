import type { CashAllocation, InvestmentClaims } from "./turnaround-plan";
import { dec, type MoneyDTO } from "./utils";

export type ActionWindow = 30 | 60 | 90;
export type ActionOwner = "cfo" | "controller" | "treasurer" | "sales" | "operations" | "procurement" | "projects" | "board";
export type ActionId =
  | "complete-records" | "reconcile-debt" | "set-covenants" | "resolve-conflict" | "weekly-cash" | "collect-receivables" | "reduce-inventory"
  | "extend-payables" | "open-lender-talks" | "market-exit" | "hold-capex" | "sign-terms" | "review-exit" | "close-exit"
  | "fund-proposal" | "hold-proposal" | "test-covenants" | "renew-forecast";

export interface PlannedAction {
  id: ActionId;
  window: ActionWindow;
  owner: ActionOwner;
  /** A lender, project or proposal the action names. */
  subject: string | null;
  amount: MoneyDTO | null;
  /** Days or months, as the action needs. */
  count: number | null;
}

export interface ActionInput {
  missingRecords: number;
  debtUnreconciled: boolean;
  /** Covenants on file, and those that cannot be tested yet. */
  covenants: { onFile: number; pending: number; breached: number };
  hasForecast: boolean;
  recovery: {
    days: { receivables: number; inventory: number; payables: number };
    cash: { receivables: MoneyDTO; inventory: MoneyDTO; payables: MoneyDTO };
  };
  /** Lenders whose terms change and the monthly payment saved, or null without a debt plan. */
  lenders: { count: number; monthlySaving: MoneyDTO } | null;
  exits: readonly { name: string; months: number; amount: MoneyDTO }[];
  claims: InvestmentClaims;
  /** Ledger projects by ID, with the decision on file. */
  projects: readonly { id: string; name: string; decision: "continue" | "review" | "exit" }[];
  allocation: Pick<CashAllocation, "status" | "shortfall">;
}

/** Turn the selected plan into dated steps. Nothing is listed unless a verified record or a chosen term calls for it. */
export function buildActionPlan(input: ActionInput): PlannedAction[] {
  const { covenants, recovery, lenders, exits, claims, projects, allocation } = input;
  const actions: PlannedAction[] = [];
  const add = (window: ActionWindow, id: ActionId, owner: ActionOwner, detail: Partial<Pick<PlannedAction, "subject" | "amount" | "count">> = {}) =>
    actions.push({ id, window, owner, subject: null, amount: null, count: null, ...detail });
  const advice = new Map(claims.review.recommendations.map(row => [row.projectId, row]));

  if (allocation.status === "overdrawn" || allocation.status === "below_reserve") add(30, "resolve-conflict", "cfo", { amount: allocation.shortfall });
  if (input.missingRecords) add(30, "complete-records", "controller", { count: input.missingRecords });
  if (input.debtUnreconciled) add(30, "reconcile-debt", "controller");
  if (!covenants.onFile || covenants.pending) add(30, "set-covenants", "treasurer", { count: covenants.pending });
  if (input.hasForecast) add(30, "weekly-cash", "treasurer");
  const { days, cash } = recovery;
  if (days.receivables) add(30, "collect-receivables", "sales", { amount: cash.receivables, count: days.receivables });
  if (days.inventory) add(30, "reduce-inventory", "operations", { amount: cash.inventory, count: days.inventory });
  if (days.payables) add(30, "extend-payables", "procurement", { amount: cash.payables, count: days.payables });
  if (lenders || covenants.breached) add(30, "open-lender-talks", "cfo", { count: covenants.breached });
  for (const row of exits) add(30, "market-exit", "projects", { subject: row.name, amount: row.amount });
  for (const row of projects) {
    // A held project keeps its value only while its remaining capex waits.
    if (row.decision !== "exit" && advice.get(row.id)?.action === "defer") add(30, "hold-capex", "projects", { subject: row.name });
  }

  if (lenders) add(60, "sign-terms", "board", { count: lenders.count, amount: lenders.monthlySaving });
  for (const row of projects) {
    const review = advice.get(row.id);
    if (row.decision !== "exit" && review?.action === "exit") add(60, "review-exit", "board", { subject: row.name, amount: review.netProceeds });
  }
  for (const row of exits) add(row.months <= 2 ? 60 : 90, "close-exit", "projects", { subject: row.name, amount: row.amount, count: row.months });

  for (const { action, proposal } of claims.allocation.decisions) {
    if (action === "approve") add(90, "fund-proposal", "projects", { subject: proposal.name, amount: proposal.capitalRequired });
    else if (claims.waitingProposals.includes(proposal.name)) add(90, "hold-proposal", "cfo", { subject: proposal.name, amount: proposal.capitalRequired });
  }
  if (covenants.onFile) add(90, "test-covenants", "treasurer", { count: covenants.onFile });
  if (input.hasForecast) add(90, "renew-forecast", "treasurer");
  return actions.sort((a, b) => dec(a.window).cmp(b.window));
}
