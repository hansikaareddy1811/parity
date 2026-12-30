import Link from "next/link";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { getPanelData } from "@/lib/workspace";
import { createDossier } from "@/reports/dossier";
import { ReportControls } from "./ReportControls";
import { ReportPreview } from "./ReportPreview";
import { SandboxDossier } from "./SandboxDossier";

export const metadata = { title: "Turnaround Dossier" };

export default async function DossierPage({ searchParams }: {
  searchParams: Promise<{ scenarioId?: string | string[] }>;
}) {
  const [data, { scenarioId }] = await Promise.all([getPanelData(), searchParams]);
  if (!data) return <EmptyWorkspace />;
  if (data.company.isDemo) return <SandboxDossier />;
  const report = Array.isArray(scenarioId) ? null : createDossier(data, scenarioId);
  if (!report) {
    return (
      <section className="panel empty-workspace">
        <h1>Scenario unavailable</h1>
        <p>Choose a saved scenario for the active company.</p>
        <Link href="/dossier?scenarioId=baseline" className="btn">Open verified baseline</Link>
      </section>
    );
  }
  return (
    <>
      <PageTitle title="Turnaround Dossier" period={data.periodLabel} />
      <ReportControls selected={report.scenarioId} revision={report.revision}
        scenarios={data.scenarios.map(({ id, name }) => ({ id, name }))} />
      <ReportPreview report={report} />
    </>
  );
}
