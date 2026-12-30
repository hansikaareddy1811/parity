"use client";

import type { ComponentProps, ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SandboxProvider } from "@/sandbox/SandboxProvider";
import { CopilotDrawer } from "./CopilotDrawer";
import { FlightStrip } from "./FlightStrip";
import { RescueMissionBar } from "./RescueMissionBar";
import { Switchboard } from "./Switchboard";

export function PanelFrame({ children, revision, ...props }: ComponentProps<typeof FlightStrip> & {
  children: ReactNode; revision?: string;
}) {
  const path = usePathname();
  if (path === "/login" || path === "/signup") return children;
  return <SandboxProvider isDemo={props.nav.demo}>
    <a className="skip-link" href="#content">Skip to content</a>
    <CopilotDrawer companyId={props.grade ? props.companyId : undefined} revision={revision}>
      <FlightStrip {...props} />
      <RescueMissionBar />
      <aside className="rail"><Switchboard {...props.nav} /></aside>
      <main id="content">{children}</main>
    </CopilotDrawer>
  </SandboxProvider>;
}
