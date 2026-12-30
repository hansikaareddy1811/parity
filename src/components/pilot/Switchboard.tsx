"use client";

import Link from "next/link";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { AccountFooter } from "./AccountFooter";
import { Check, Play, RotateCcw } from "lucide-react";
import { usePathname } from "next/navigation";
import { Database, Radar, Activity, ChartPie, Landmark, FileText } from "lucide-react";

const routes = [
  ["00", "data", "Data", Database],
  ["01", "radar", "Radar", Radar],
  ["02", "survival", "Survival", Activity],
  ["03", "capital", "Capital", ChartPie],
  ["04", "debt", "Debt Lab", Landmark],
  ["05", "dossier", "Dossier", FileText],
] as const;

export interface NavigationProps {
  alerts: string[];
  demo: boolean;
  email?: string;
}

export function Switchboard({ alerts, demo, email, onNavigate }: NavigationProps & { onNavigate?: () => void }) {
  const path = usePathname();
  const { computed, isSolved, applySolvedTurnaround, resetSandbox, storageError, year } = useSandbox();
  const live = demo ? computed.flags.filter(flag => flag.severity === "critical").map(flag => flag.targetModule) : alerts;
  return (
    <div className="switchboard">
      <div className="rail-label eyebrow muted">Modules</div>
      <nav aria-label="Modules">
        {routes.map(([number, slug, label, Icon]) => {
          const critical = slug === "radar" ? live.length > 0 : live.includes(slug);
          return (
            <Link key={slug} href={"/" + slug} onClick={onNavigate}
              aria-current={path === "/" + slug ? "page" : undefined}>
              <span className="nav-index">{number}</span>
              <Icon aria-hidden size={17} strokeWidth={1.65} />
              {label}
              {critical && <span className="dot bad"><span className="sr-only">Critical alerts</span></span>}
            </Link>
          );
        })}
      </nav>
      {demo ? <div className="sandbox-tools">
        <span className="eyebrow">Sandbox · Browser local</span>
        {storageError && <p role="status">Browser storage unavailable. Changes last until reload.</p>}
        <button className="btn primary" data-active={isSolved}
          onClick={() => { if (!isSolved) applySolvedTurnaround(); onNavigate?.(); }}>
          {isSolved ? <><Check size={15} /> Turnaround Active</> : <><Play size={13} /> Simulate Turnaround</>}
        </button>
        <button className="btn" title={"Reset this company’s " + year + " simulation"} onClick={() => { resetSandbox(); onNavigate?.(); }}><RotateCcw size={13}/>Reset</button>
      </div> : null}
      <AccountFooter email={email} onNavigate={onNavigate} />
    </div>
  );
}
