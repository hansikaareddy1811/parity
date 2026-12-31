import { getAIStatus } from "@/ai/client";
import { isVisionModel } from "@/lib/byok";
import { getViewer, privateRepository } from "@/lib/session";
import { activeCompanyKey, getActiveCompanyData } from "@/lib/workspace";
import { CompanySetup } from "./CompanySetup";
import { DataHub, SandboxDataHub } from "./DataHub";

export const metadata = { title: "Data Hub" };

export default async function DataPage() {
  const selected = await activeCompanyKey();
  const repository = await privateRepository(selected);
  const status = getAIStatus();
  const provider = status.ok ? status.provider : "local";
  const ai = { provider, model: status.model, vision: status.ok && isVisionModel(provider, status.model) };
  if (!repository) return <SandboxDataHub ai={ai} signedIn={Boolean(await getViewer())} />;
  const [intake, workspace] = await Promise.all([repository.getIntake(selected), getActiveCompanyData(selected)]);
  if (!intake || !workspace) return <CompanySetup expanded />;
  return <DataHub key={intake.company.id} intake={intake} workspace={workspace} ai={ai} />;
}
