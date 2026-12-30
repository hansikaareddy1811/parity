import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { getViewer } from "@/lib/session";
import { AuthForm } from "./AuthForm";

export async function AuthPage({ mode }: { mode: "login" | "signup" }) {
  if (await getViewer()) redirect("/data");
  return <AuthForm mode={mode} google={Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)} />;
}
