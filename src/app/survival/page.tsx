import { FileCheck } from "lucide-react";
import Link from "next/link";
import { DataRequired } from "@/components/pilot/DataRequired";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { planData } from "@/lib/turnaround";
import { getPanelData } from "@/lib/workspace";
import SurvivalPanel from "./SurvivalPanel";

export const metadata = { title: "Survival & Cash Unlock" };

export default async function SurvivalPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;
  const { company, readiness, survival, schedule } = data;
  const renewal = readiness.cashSchedule === "renewal";
  return (
    <>
      <PageTitle title="Survival & Cash Unlock" period={data.periodLabel} />
      {survival ? <SurvivalPanel key={company.id + schedule?.weeklyScheduleJson[0]?.weekStart}
        data={planData(data)} /> :
        <DataRequired items={["cashSchedule"]} readiness={readiness}
          title={renewal ? "Renew the weekly cash schedule" : "The survival simulator needs a weekly cash schedule"}
          reason={renewal
            ? "The saved schedule starts before the " + data.periodLabel + " close, so its opening cash belongs to an earlier period. Update the 13 weeks to run the simulator again."
            : "Fill 13 weeks of receipts, operating outflows and debt service from your verified statements and loan ledger, then check and confirm them. Opening cash comes from the verified balance sheet."}>
          <Link href="/data?prefill=1#cash-schedule" className="btn"><FileCheck size={14} aria-hidden /> Prefill from Verified Data</Link>
        </DataRequired>}
    </>
  );
}
