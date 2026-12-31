import type { Proposal } from "@/lib/planning";
import { immutable } from "./presets";

// Illustrative proposals in INR crores, sized to the demo companies' cash. None describes a real project.
const proposal = (row: number) => `5d1f0c42-7a3e-4b18-9c60-${String(row).padStart(12, "0")}`;
const terms = { discountRatePct: null, taxRatePct: 25, depreciationRatePct: 20, workingCapital: "0", terminalValue: "0", rampUpYears: 0 };

export const sampleProposals: readonly Proposal[] = immutable([
  {
    ...terms, id: proposal(1), name: "Process Automation (Sample)", initialCapex: "3.50", workingCapital: "0.30", terminalValue: "0.40",
    cashFlows: ["1.20", "1.60", "1.75", "1.75", "1.60"], riskScore: 3, strategicImportance: 7,
  },
  {
    ...terms, id: proposal(2), name: "Rooftop Solar (Sample)", initialCapex: "4.20", depreciationRatePct: 10, terminalValue: "0.60",
    cashFlows: ["1.10", "1.10", "1.10", "1.08", "1.08", "1.06", "1.06", "1.04", "1.04", "1.02"], riskScore: 2, strategicImportance: 5,
  },
  {
    ...terms, id: proposal(3), name: "Regional Service Hub (Sample)", initialCapex: "6.00", workingCapital: "0.80", terminalValue: "1.50",
    rampUpYears: 1, cashFlows: ["1.80", "2.90", "3.60", "3.80", "3.80", "3.60"], riskScore: 6, strategicImportance: 8,
  },
  {
    ...terms, id: proposal(4), name: "Export Line (Sample)", initialCapex: "5.00", workingCapital: "1.20", terminalValue: "0.80", discountRatePct: 16,
    cashFlows: ["1.40", "2.40", "3.20", "3.60", "3.60"], riskScore: 9, strategicImportance: 6,
  },
]);
