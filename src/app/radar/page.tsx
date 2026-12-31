import Link from "next/link";
import { simulateAvailableDebt } from "@/engine/partial";
import { railReadings } from "@/lib/datum-rail";
import { covenantsNotAssessed } from "@/lib/readiness";
import { workspaceTurnaround } from "@/lib/turnaround";
import { getPanelData } from "@/lib/workspace";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { Radar } from "./Radar";
import styles from "./radar.module.css";

export const metadata = { title: "Diagnostic Radar" };

export default async function RadarPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  const { completeness, readiness, statement } = data;
  const baseline = simulateAvailableDebt(data.loans, data.covenants, data.statement, {
    rateReductionBps: 0, tenureExtensionMonths: 0, principalPaydownFromCash: 0,
  });
  const view = workspaceTurnaround(data);
  return (
    <>
      <PageTitle title="Diagnostic Radar" period={data.periodLabel}>
        {completeness.pct < 100 && <Link href="/data" className={styles.pill}>Financial profile · {completeness.pct}% complete</Link>}
        {!data.covenants.length && <Link href="/debt" className={styles.pill}>{covenantsNotAssessed}</Link>}
      </PageTitle>
      <Radar score={data.scorecard} flags={data.flags} history={data.history} view={view}
        projected={railReadings(view.projected, statement, view.impact, 0, { readiness, totalDebt: view.terms ? view.impact.after.totalDebt : statement.totalDebt })}
        readings={railReadings(data.scorecard, statement, baseline, 0, { readiness, totalDebt: statement.totalDebt })} />
    </>
  );
}
