import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono } from "next/font/google";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { IntroReveal } from "@/components/pilot/IntroReveal";
import { PanelFrame } from "@/components/pilot/PanelFrame";
import { getAccount } from "@/lib/session";
import { simulateSurvival } from "@/engine/survival";
import { noStress } from "@/lib/planning";
import { activeCompanyKey, getPanelData } from "@/lib/workspace";
import "@/lib/env";
import "./globals.css";

const editorial = Instrument_Serif({ weight: "400", subsets: ["latin"], variable: "--instrument" });
const figures = JetBrains_Mono({ subsets: ["latin"], variable: "--jetbrains" });

export const metadata: Metadata = {
  title: { default: "Parity Turnaround OS", template: "%s · Parity" },
  applicationName: "Parity",
  description: "Parity brings financial health, cash planning, capital allocation and debt restructuring into one workspace.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [data, account, selected] = await Promise.all([getPanelData(), getAccount(), activeCompanyKey()]);
  const companyId = data?.company.id ?? account?.companies.find(c => c.id === selected)?.id;
  const dark = (await cookies()).get("helios-theme")?.value === "dark";
  // Undefined means there is no current schedule. Null means the schedule never runs short.
  const dayZero = data?.survival ? simulateSurvival(data.survival, noStress).dayZeroWeek : undefined;
  const alerts = data?.flags.filter((flag) => flag.severity === "critical").map((flag) => flag.targetModule) ?? [];
  const nav = { alerts, demo: data?.company.isDemo ?? false, email: account?.viewer.email };
  return (
    <html lang="en" className={`${editorial.variable} ${figures.variable}`} data-theme={dark ? "dark" : "light"}>
      <body>
        <IntroReveal />
        <PanelFrame userId={account?.viewer.id} key={companyId} dark={dark} nav={nav} companyId={companyId}
          verified={Boolean(data?.completeness.completed)}
          revision={[data?.lastConfirmation, data?.debtPosition.governingDebt, data?.survival?.weeklyScheduleJson[0]?.weekStart, data?.turnaround.revision].join("|")}
          companies={account?.companies ?? []} dayZero={dayZero} horizon={data?.survival?.weeklyScheduleJson.length}
          grade={data?.scorecard.distressGrade ?? undefined} debt={data?.debtPosition.governingDebt ?? null}>
          {children}
        </PanelFrame>
      </body>
    </html>
  );
}
