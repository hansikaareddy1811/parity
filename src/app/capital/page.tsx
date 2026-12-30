import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { getPanelData } from "@/lib/workspace";
import CapitalPanel from "./CapitalPanel";

export const metadata = { title: "Capital Allocation" };

export default async function CapitalPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  return (
    <>
      <PageTitle title="Capital Allocation" period={data.periodLabel} />
      <CapitalPanel key={data.company.id} projects={data.projects} />
    </>
  );
}
