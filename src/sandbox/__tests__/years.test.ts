import { describe, expect, it } from "vitest";
import { sandboxCopilot, sandboxPrompts } from "@/ai/sandbox-copilot";
import { validateDatabase } from "@/db/local-schema";
import { computeSandbox } from "../compute";
import { isDemoYear, storageKey, yearKey } from "../overlay";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "../presets";
import { demoYears, presetIds } from "../types";
import { analyzeTrends } from "@/engine/trends";
import { historyFor, presetHistory } from "../history";
import { presetCloses, presetForYear } from "../years";

const balances = {
  "sample-ev": { FY24: 1034, FY25: 1300, FY26: 1240 },
  "kova-consumer": { FY24: 210, FY25: 220, FY26: 228 },
  "verve-precision": { FY24: 555, FY25: 600, FY26: 580 },
};

describe.each(presetIds)("%s financial years", id => {
  it.each(demoYears)("%s uses one matched reporting period and forecast", year => {
    const preset = presetForYear(id, year);
    const { company, survivalProfile, ...rows } = preset;
    const db = { ...rows, companies: [company], survivalProfiles: [survivalProfile],
      uploadedDocuments: [], scenarios: [], auditLogs: [] };
    expect(validateDatabase(db)).toEqual(db);
    const end = "20" + year.slice(2);
    for (const row of rows.financialStatements) {
      expect(row).toMatchObject({ periodLabel: year, isVerified: true,
        lineItemsJson: { periodStart: String(Number(end) - 1) + "-04-01", periodEnd: end + "-03-31" } });
    }
    expect(rows.financialStatements.find(s => s.statementType === "balance_sheet")?.cashAndEquivalents)
      .toBe(survivalProfile.startingCash);
    expect(survivalProfile.weeklyScheduleJson[0]?.weekStart).toBe(end + "-04-01");
    expect(survivalProfile.weeklyScheduleJson.at(-1)?.weekStart).toBe(end + "-06-24");
    const crisis = computeSandbox(preset);
    expect(crisis.base.periodLabel).toBe(year);
    expect(crisis.debt.before.totalDebt).toBe(balances[id][year]);
    expect(crisis.completed).toBe(0);
    expect(sandboxCopilot(sandboxPrompts[0]!, preset, crisis)).toContain(year);
    expect(computeSandbox(preset, SOLVED_OVERLAYS[id]).isSolved).toBe(true);
    expect(Object.isFrozen(preset.financialStatements[0])).toBe(true);
  });
});

it("retains FY25 saves and isolates the other years", () => {
  const keys = presetIds.flatMap(id => {
    expect(storageKey(id, "FY25")).toBe("parity:sandbox:v1:" + id);
    expect(presetForYear(id, "FY25")).toBe(SANDBOX_PRESETS[id]);
    return [yearKey(id), ...demoYears.map(year => storageKey(id, year))];
  });
  expect(new Set(keys).size).toBe(keys.length);
  for (const invalid of ["FY99", null, "__proto__", "2025"]) expect(isDemoYear(invalid)).toBe(false);
});

describe.each(presetIds)("%s history", id => {
  it("adds a valid comparison year and never shows a year after the selected one", () => {
    const [prior] = presetCloses(id, "FY26");
    const { company, survivalProfile, ...rows } = prior!;
    const db = { ...rows, companies: [company], survivalProfiles: [survivalProfile], uploadedDocuments: [], scenarios: [], auditLogs: [] };
    expect(validateDatabase(db)).toEqual(db);
    expect(computeSandbox(prior!).base.debtPosition.status).toBe("balanced");
    const labels = (year: typeof demoYears[number]) => presetHistory(id, year).map(row => row.label);
    expect(labels("FY24")).toEqual(["FY23", "FY24"]);
    expect(labels("FY25")).toEqual(["FY23", "FY24", "FY25"]);
    expect(labels("FY26")).toEqual(["FY23", "FY24", "FY25", "FY26"]);
    expect(historyFor(company.id, "FY25")).toBe(presetHistory(id, "FY25"));
  });
  it("ends each history on the grade and ratios Radar shows", () => {
    for (const year of demoYears) {
      const latest = analyzeTrends(presetHistory(id, year)).years.at(-1)!;
      const { scorecard } = computeSandbox(presetForYear(id, year));
      expect(latest.distressGrade).toBe(scorecard.distressGrade);
      expect(latest.values.dscr).toBe(scorecard.ratios.dscr);
      expect(latest.values.netMarginPct).toBe(scorecard.ratios.netMarginPct);
    }
  });
});

it("has no history for a company outside the demo", () => {
  expect(historyFor("unknown", "FY25")).toEqual([]);
});
