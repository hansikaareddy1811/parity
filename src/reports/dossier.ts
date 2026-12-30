import { createHash } from "node:crypto";
import type { Workspace } from "@/lib/workspace";
import { reportSections, type Report } from "./sections";

export { display, type Cell, type Format, type Section, type Table } from "./sections";

// Only the server stamps a revision. Browser previews never import node:crypto.
export function stampDossier(report: Report, companyId: string, lastConfirmation?: string) {
  const revision = createHash("sha256").update(companyId).update(lastConfirmation ?? "")
    .update(JSON.stringify(report)).digest("hex").slice(0, 24);
  return { ...report, revision };
}

export type Dossier = ReturnType<typeof stampDossier>;

export function createDossier(data: Workspace, scenarioId = data.scenarios[0]?.id ?? "baseline") {
  const selected = data.scenarios.find((s) => s.id === scenarioId);
  if (scenarioId !== "baseline" && !selected) return null;
  const report = reportSections(data, scenarioId, selected?.name ?? "Verified baseline", selected?.assumptionsJson);
  return stampDossier(report, data.company.id, data.lastConfirmation);
}
