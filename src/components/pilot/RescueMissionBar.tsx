"use client";

import Link from "next/link";
import { ArrowRight, Check, X } from "lucide-react";
import { useSandbox } from "@/sandbox/SandboxProvider";

const objectives = [
  ["survive", "survival", "Survive 13 Weeks", "Survive"],
  ["capital", "capital", "Cut Bleeding Capital", "Capital"],
  ["covenants", "debt", "Cure Covenants", "Covenants"],
] as const;

export function RescueMissionBar() {
  const { isDemo, computed, overlay, dismissMission, isSolved } = useSandbox();
  if (!isDemo || overlay.missionDismissed) return null;
  return (
    <nav className="mission-bar" aria-label="Rescue Mission" data-solved={isSolved}>
      <strong className="mission-title eyebrow">Rescue Mission</strong>
      <div className="objectives">
        {objectives.map(([key, slug, label, short]) => {
          const done = computed.objectives[key];
          return <Link key={slug} href={"/" + slug} data-done={done} aria-label={label + (done ? " · Complete" : " · Incomplete")}>
            <i aria-hidden>{done && <Check size={13} strokeWidth={2.6} />}</i>
            <span>{label}</span><span>{short}</span>
          </Link>;
        })}
      </div>
      <span className="mission-count mono" role="status">{computed.completed} / 3<span> COMPLETE</span></span>
      {isSolved && <Link href="/dossier" className="mission-report" aria-label="View Board Dossier">
        <span>View Board Dossier</span><ArrowRight size={15} />
      </Link>}
      <button aria-label="Dismiss rescue mission" className="icon-button" onClick={dismissMission}><X size={15} /></button>
    </nav>
  );
}
