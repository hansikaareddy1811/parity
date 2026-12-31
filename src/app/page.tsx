import { getViewer } from "@/lib/session";
import { activeCompanyKey } from "@/lib/workspace";
import { Welcome } from "./Welcome";

export default async function Home() {
  const viewer = await getViewer();
  return <Welcome email={viewer?.email} privateActive={!!viewer && (await activeCompanyKey()) !== "gensol-demo"} />;
}
