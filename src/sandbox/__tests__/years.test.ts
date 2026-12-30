import { describe, expect, it } from "vitest";
import { sandboxCopilot, sandboxPrompts } from "@/ai/sandbox-copilot";
import { validateDatabase } from "@/db/local-schema";
import { computeSandbox } from "../compute";
import { isDemoYear, storageKey, yearKey } from "../overlay";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "../presets";
import { demoYears, presetIds } from "../types";
import { presetForYear } from "../years";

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
