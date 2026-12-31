import { ArrowDown, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { Workspace } from "@/lib/workspace";
import { isReady, itemAction, itemKeys, profileItems, type ProfileItem } from "@/lib/readiness";
import styles from "./data.module.css";

const notes = { verified: "Verified", not_required: "Not required · no debt", missing: "Missing", renewal: "Needs renewal" };

export function Completeness({ readiness, completeness, history, onOpen }: Pick<Workspace, "readiness" | "completeness" | "history"> & {
  onOpen: (item: ProfileItem) => void;
}) {
  return <section className={"panel " + styles.profileCard} aria-label="Financial profile completeness">
    <div className={styles.score}>
      <h2 className="eyebrow">Financial profile · {completeness.pct}% complete</h2>
      <div className={styles.meter} role="progressbar" aria-label="Financial profile" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={completeness.pct}><i style={{ width: completeness.pct + "%" }} /></div>
    </div>
    <ul className={styles.checklist}>
      {itemKeys.map(item => {
        const state = readiness[item];
        const done = isReady(state);
        const { label, hash } = profileItems[item];
        return <li key={item} data-item={item} data-state={state}>
          <span aria-hidden className={done ? "good" : "muted"}>{done ? "✓" : "○"}</span>
          <div><strong>{label}</strong><span className="muted">{notes[state]}</span></div>
          {!done && <a href={"#" + hash} onClick={() => onOpen(item)} aria-label={itemAction(item, state) + " " + label}>
            {itemAction(item, state)} <ArrowDown size={12} aria-hidden />
          </a>}
        </li>;
      })}
    </ul>
    {history.length > 0 && <p className={styles.years}>
      <span className="muted">Verified periods on file</span>
      <span className="mono">{history.map(period => period.label).join(" · ")}</span>
      {history.length > 1 ? <Link href="/radar#trends">Historical Trends <ArrowUpRight size={12} aria-hidden /></Link>
        : <span className="muted">Confirm another full year to compare trends. Earlier years are kept.</span>}
    </p>}
  </section>;
}
