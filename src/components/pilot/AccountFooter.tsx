"use client";

import { clearByok } from "@/lib/byok";
import { useByok } from "./ByokModal";
import Link from "next/link";
import { LogIn, LogOut } from "lucide-react";
import { useState } from "react";

export function AccountFooter({ email, onNavigate }: { email?: string; onNavigate?: () => void }) {
  const { userId } = useByok();
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  async function leave() {
    if (userId) clearByok(userId);
    setState("pending");
    try {
      const { authClient } = await import("@/lib/auth-client");
      const result = await authClient.signOut();
      if (result.error) throw new Error();
      window.location.replace("/radar");
    } catch { setState("failed"); }
  }
  return <div className="account-footer">
    {email ? <>
      <span title={email} className="mono">{email}</span>
      <button disabled={state === "pending"} onClick={leave}><LogOut size={14} />{state === "pending" ? "Signing out…" : "Sign out"}</button>
      {state === "failed" && <span role="alert" className="bad">Sign out failed. Retry.</span>}
    </> : <Link href="/login?next=/data" onClick={onNavigate}><LogIn size={14} /> Sign in</Link>}
  </div>;
}
