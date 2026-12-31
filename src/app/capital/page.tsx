import { DataRequired } from "@/components/pilot/DataRequired";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { planData } from "@/lib/turnaround";
import { getPanelData } from "@/lib/workspace";
import CapitalPanel from "./CapitalPanel";

export const metadata = { title: "Capital Allocation" };

export default async function CapitalPage({ searchParams }: { searchParams: Promise<{ project?: string | string[]; at?: string | string[] }> }) {
  const [data, { project, at }] = await Promise.all([getPanelData(), searchParams]);
  if (!data) return <EmptyWorkspace />;
  return (
    <>
      <PageTitle title="Capital Allocation" period={data.periodLabel} />
      {!data.projects.length && <DataRequired items={["projectLedger"]} readiness={data.readiness} title="Capital allocation needs a project ledger"
        reason="Upload each project's investment, cash flows, returns and liquidation value to rank performance and test exits. You can plan new proposals below without it." />}
      <CapitalPanel key={JSON.stringify([data.company.id, project, at])} data={planData(data)}
        focus={typeof project === "string" ? project : null} />
    </>
  );
}
