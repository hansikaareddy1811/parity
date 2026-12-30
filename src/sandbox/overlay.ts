import { z } from "zod";
import { presetForYear } from "./years";
import { defaultYear, demoYears, presetIds, type DemoYear, type PresetId, type SandboxOverlayState } from "./types";

const limits = (max: number) => z.int().min(0).max(max);
const debt = z.strictObject({
  rateReductionBps: limits(600), tenureExtensionMonths: limits(60), applyFreedCash: z.boolean(),
});
const saved = z.strictObject({
  id: z.uuid(), createdAt: z.iso.datetime(), name: z.string().trim().min(1).max(80), controls: debt,
});

// Existing FY25 simulations retain the original key.
export const storageKey = (id: PresetId, year: DemoYear = defaultYear) =>
  "parity:sandbox:v1:" + id + (year === defaultYear ? "" : ":" + year);
export const yearKey = (id: PresetId) => "parity:sandbox:v1:year:" + id;
export function isDemoYear(value: unknown): value is DemoYear {
  return demoYears.some(year => year === value);
}
export const activeKey = "parity:sandbox:v1:active";
export function isPresetId(id: unknown): id is PresetId {
  return presetIds.some(key => key === id);
}

// Storage and export bodies are untrusted. A bad preset must not affect its neighbors.
export function parseOverlay(id: PresetId, input: unknown, year: DemoYear = defaultYear): SandboxOverlayState | null {
  const { projects, survivalProfile } = presetForYear(id, year);
  const result = z.strictObject({
    survivalControls: z.strictObject({
      revenueDropPct: limits(100), arDelayDays: limits(91),
      arTightenDays: limits(survivalProfile.receivablesDays), inventoryCutDays: limits(survivalProfile.inventoryDays),
      apStretchDays: limits(90),
    }),
    projectDecisions: z.record(z.uuid().refine(key => projects.some(p => p.id === key)), z.enum(["continue", "review", "exit"])),
    debtControls: debt, savedScenarios: z.array(saved).max(100), missionDismissed: z.boolean(),
  }).safeParse(input);
  if (!result.success) return null;
  const rows = result.data.savedScenarios;
  return new Set(rows.map(row => row.id)).size === rows.length ? result.data : null;
}
