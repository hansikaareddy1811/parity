import { DataRequired } from "@/components/pilot/DataRequired";
import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { canRestructure } from "@/engine/partial";
import { planData } from "@/lib/turnaround";
import { getPanelData } from "@/lib/workspace";
import { readTerms } from "@/ai/copilot-reply";
import { DebtLab } from "./DebtLab";

export const metadata = { title: "Debt & Covenant Lab" };

export default async function DebtPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [data, query] = await Promise.all([getPanelData(), searchParams]);
  if (!data) return <EmptyWorkspace />;

  const { company, periodLabel, loans, readiness } = data;
  const ready = canRestructure(loans) && periodLabel !== null;
  const proposed = ready ? readTerms(query, loans.map(loan => loan.id)) : null;
  return (
    <>
      <PageTitle title="Debt & Covenant Lab" period={periodLabel} />
      {readiness.loanLedger === "missing" ? <DataRequired items={["loanLedger"]} readiness={readiness}
        title="Debt Lab needs a loan ledger"
        reason="Upload each facility's lender, principal, rate, repayment and maturity to see exposure and repayments. Restructuring also uses the statement close date." /> : <DebtLab
        // Each Co-Pilot proposal opens the lab at its own terms, even when the page is already open.
        key={JSON.stringify([company.id, proposed, proposed && query.at])}
        proposed={proposed}
        data={planData(data)}
        ready={ready}
      />}
    </>
  );
}
