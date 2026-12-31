import { simulateDebt } from "@/engine/debt";
import { railReadings } from "@/lib/datum-rail";
import { getPanelData } from "@/lib/workspace";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { Radar } from "./Radar";

export const metadata = { title: "Diagnostic Radar" };

export default async function RadarPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  const baseline = simulateDebt(data.loans, data.covenants, data.statement, {
    rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0,
  });
  return (
    <>
      <PageTitle title="Diagnostic Radar" period={data.periodLabel} />
      <Radar score={data.scorecard} flags={data.flags} readings={railReadings(data.scorecard, data.statement, baseline)} />
    </>
  );
}
