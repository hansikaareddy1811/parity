import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { getPanelData } from "@/lib/workspace";
import SurvivalPanel from "./SurvivalPanel";

export const metadata = { title: "Survival & Cash Unlock" };

export default async function SurvivalPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  return (
    <>
      <PageTitle title="Survival & Cash Unlock" period={data.periodLabel} />
      <SurvivalPanel key={data.company.id} profile={data.survival} />
    </>
  );
}
