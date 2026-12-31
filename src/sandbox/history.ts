import { prepareProfile, type HistoryPeriod } from "@/lib/prepare-workspace";
import { presetIds, type DemoYear, type PresetId } from "./types";
import { presetCloses, presetForYear } from "./years";

const cached = new Map<string, HistoryPeriod[]>();

/** Synthetic closes up to the selected year. Each one carries its own loan ledger. */
export function presetHistory(id: PresetId, year: DemoYear): HistoryPeriod[] {
  const key = id + ":" + year;
  const saved = cached.get(key);
  if (saved) return saved;
  const history = presetCloses(id, year).flatMap(close => prepareProfile(close).history);
  cached.set(key, history);
  return history;
}

/** Find the history for a rendered demo company. The period label is the selected year. */
export function historyFor(companyId: string, year: string): HistoryPeriod[] {
  const id = presetIds.find(key => presetForYear(key, "FY25").company.id === companyId);
  return id ? presetHistory(id, year as DemoYear) : [];
}
