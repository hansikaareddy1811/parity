import { getPanelData } from "@/lib/workspace";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { Radar } from "./Radar";

export const metadata = { title: "Diagnostic Radar" };

export default async function RadarPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  return (
    <>
      <PageTitle title="Diagnostic Radar" period={data.periodLabel} />
      <Radar score={data.scorecard} flags={data.flags} />
    </>
  );
}
