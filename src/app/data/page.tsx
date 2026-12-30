import { getAIStatus } from "@/ai/client";
import { getViewer, privateRepository } from "@/lib/session";
import { activeCompanyKey } from "@/lib/workspace";
import { CompanySetup } from "./CompanySetup";
import { DataHub, SandboxDataHub } from "./DataHub";

export const metadata = { title: "Data Hub" };

export default async function DataPage() {
  const selected = await activeCompanyKey();
  const repository = await privateRepository(selected);
  const provider = getAIStatus().provider;
  if (!repository) return <SandboxDataHub provider={provider} signedIn={Boolean(await getViewer())} />;
  const intake = await repository.getIntake(selected);
  if (!intake) return <CompanySetup expanded />;
  return <DataHub key={intake.company.id} intake={intake} provider={provider} />;
}
