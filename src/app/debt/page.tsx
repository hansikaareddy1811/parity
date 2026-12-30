import { EmptyWorkspace, PageTitle } from "@/components/pilot/Panel";
import { getPanelData } from "@/lib/workspace";
import { DebtLab } from "./DebtLab";

export const metadata = { title: "Debt & Covenant Lab" };

export default async function DebtPage() {
  const data = await getPanelData();
  if (!data) return <EmptyWorkspace />;

  const { company, periodLabel, loans, covenants, portfolio, statement, scenarios } = data;
  return (
    <>
      <PageTitle title="Debt & Covenant Lab" period={periodLabel} />
      <DebtLab
        key={company.id}
        companyId={company.id}
        loans={loans}
        covenants={covenants}
        statement={statement}
        freedCashFromExits={portfolio.freedCashFromExits}
        scenarios={scenarios}
      />
    </>
  );
}
