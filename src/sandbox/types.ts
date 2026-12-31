import type { VerifiedProfile } from "@/db/repository";
import type { CapitalPlan, ForecastPlan, LenderTerms } from "@/lib/planning";
import type { computeSandbox } from "./compute";

export const demoYears = ["FY26", "FY25", "FY24"] as const;
export type DemoYear = typeof demoYears[number];
export const defaultYear: DemoYear = "FY25";

export const presetIds = ["sample-ev", "kova-consumer", "verve-precision"] as const;
export type PresetId = typeof presetIds[number];
export type CompanyWorkspaceDTO = VerifiedProfile & {
  survivalProfile: NonNullable<VerifiedProfile["survivalProfile"]>;
};
export type SavedScenarioDTO = {
  id: string;
  name: string;
  createdAt: string;
  controls: SandboxOverlayState["debtControls"];
};
export type SandboxOverlayState = {
  survivalControls: {
    revenueDropPct: number;
    arDelayDays: number;
    arTightenDays: number;
    inventoryCutDays: number;
    apStretchDays: number;
  };
  projectDecisions: Record<string, "continue" | "review" | "exit">;
  debtControls: {
    rateReductionBps: number; tenureExtensionMonths: number; applyFreedCash: boolean; loanId?: string | null;
    facilities?: Record<string, LenderTerms>;
  };
  /** Proposals and limits in 03 CAPITAL. Absent until the visitor changes one. */
  capitalPlan?: CapitalPlan;
  /** Horizon, edits, actual weeks and debt basis in 02 SURVIVAL. Absent until the visitor changes one. */
  forecast?: ForecastPlan;
  savedScenarios: SavedScenarioDTO[];
  missionDismissed: boolean;
};
export type ComputedSandboxState = ReturnType<typeof computeSandbox>;
