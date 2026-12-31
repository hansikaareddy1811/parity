"use client";

import type { ComponentProps, ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SandboxProvider } from "@/sandbox/SandboxProvider";
import { ByokScope } from "./ByokModal";
import { CopilotDrawer } from "./CopilotDrawer";
import { FlightStrip } from "./FlightStrip";
import { RescueMissionBar } from "./RescueMissionBar";
import { Switchboard } from "./Switchboard";

export function PanelFrame({ children, revision, userId, ...props }: ComponentProps<typeof FlightStrip> & {
  children: ReactNode; revision?: string; userId?: string;
}) {
  const path = usePathname();
  if (path === "/login" || path === "/signup") return children;
  return <ByokScope.Provider key={userId ?? "anon"} value={userId}>
    <SandboxProvider isDemo={props.nav.demo || path === "/"}>
    {path === "/" ? children : <>
    <a className="skip-link" href="#content">Skip to content</a>
    <CopilotDrawer companyId={props.verified ? props.companyId : undefined} revision={revision}>
      <FlightStrip {...props} />
      <RescueMissionBar />
      <aside className="rail"><Switchboard {...props.nav} /></aside>
      <main id="content">{children}</main>
    </CopilotDrawer>
    </>}
  </SandboxProvider>
  </ByokScope.Provider>;
}
