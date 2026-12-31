import { pillarSources, type Pillar, type Source } from "@/engine/partial";
import type { ReviewItem } from "@/engine/reconciliation";

export type ProfileItem = ReviewItem;
export type ItemState = "verified" | "not_required" | "missing" | "renewal";
export type Readiness = Record<ProfileItem, ItemState>;

// Shared by the checklist, the Datum Rail inspector and the module empty states.
export const profileItems: Record<ProfileItem, { label: string; hash: string; action: string }> = {
  balanceSheet: { label: "Balance Sheet", hash: "balance-sheet", action: "Upload" },
  incomeStatement: { label: "Income Statement", hash: "income-statement", action: "Upload" },
  cashFlow: { label: "Cash Flow Statement", hash: "cash-flow-statement", action: "Upload" },
  loanLedger: { label: "Loan Ledger", hash: "loan-ledger", action: "Upload" },
  projectLedger: { label: "Project Ledger", hash: "project-ledger", action: "Upload" },
  cashSchedule: { label: "Weekly Cash Schedule", hash: "cash-schedule", action: "Enter" },
};
export const itemKeys = Object.keys(profileItems) as ProfileItem[];

export const itemHref = (item: ProfileItem) => "/data#" + profileItems[item].hash;
export const isReady = (state: ItemState) => state === "verified" || state === "not_required";

export function itemFromHash(hash: string) {
  return itemKeys.find(key => "#" + profileItems[key].hash === hash) ?? null;
}

export function itemAction(item: ProfileItem, state: ItemState) {
  return state === "renewal" ? "Renew" : profileItems[item].action;
}

const sourceItems: Record<Source, ProfileItem> = {
  balance: "balanceSheet", income: "incomeStatement", cash: "cashFlow", loans: "loanLedger",
};

export type Requirement = { item: ProfileItem; label: string; ready: boolean; href: string; action: string };

export function requirements(items: readonly ProfileItem[], readiness: Readiness): Requirement[] {
  return items.map(item => ({
    item, label: profileItems[item].label, ready: isReady(readiness[item]), href: itemHref(item),
    action: itemAction(item, readiness[item]),
  }));
}

export function pillarRequirements(pillar: Pillar, readiness: Readiness) {
  return requirements(pillarSources[pillar].map(source => sourceItems[source]), readiness);
}

export const covenantsNotAssessed = "Covenants not assessed";
