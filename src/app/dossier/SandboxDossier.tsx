"use client";

import { useMemo, useState } from "react";
import { PageTitle } from "@/components/pilot/Panel";
import { sandboxReport } from "@/reports/sections";
import { computeSandbox } from "@/sandbox/compute";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { ReportControls } from "./ReportControls";
import { ReportPreview } from "./ReportPreview";

export function SandboxDossier() {
  const { computed, overlay, activePresetId, preset, resetVersion } = useSandbox();
  // A saved selection is a preview only. A reset or a new simulation returns to live terms.
  const [selection, select] = useState<{ id: string; version: number }>();
  const saved = selection?.version === resetVersion
    ? overlay.savedScenarios.find(scenario => scenario.id === selection.id)
    : undefined;
  const projection = useMemo(() => saved
    ? computeSandbox(preset, { ...overlay, debtControls: saved.controls })
    : computed, [preset, computed, overlay, saved]);
  const scenarioName = saved?.name ?? (projection.isSolved ? "Simulated turnaround" : "Live projection");
  const report = sandboxReport(projection, scenarioName);
  return (
    <>
      <PageTitle title="Turnaround Dossier" period={projection.base.periodLabel} />
      <ReportControls key={activePresetId + resetVersion} selected={saved?.id ?? "live"} scenarios={overlay.savedScenarios}
        sandbox={{ computed: projection, scenarioName, onSelect: id => select({ id, version: resetVersion }) }} />
      <ReportPreview report={report} />
    </>
  );
}
