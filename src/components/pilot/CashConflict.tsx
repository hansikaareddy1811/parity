import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { CashAllocation } from "@/engine/turnaround-plan";
import { money } from "@/lib/format";
import { conflictText, moduleNames } from "@/lib/plan-copy";
import styles from "./Turnaround.module.css";

const claims = [["/debt", moduleNames.debt], ["/capital", moduleNames.capital]] as const;

/** Modules share one cash pool. Show the exact gap wherever a claim on it can be changed. */
export function CashConflict({ allocation, current }: { allocation: CashAllocation; current?: "/capital" | "/debt" }) {
  const text = conflictText(allocation);
  if (!text) return null;
  const overdrawn = allocation.status === "overdrawn";
  return <section className={styles.conflict} data-tone={overdrawn ? "bad" : "watch"} role="alert" aria-label="Cash Allocation Conflict">
    <TriangleAlert size={19} aria-hidden className={overdrawn ? "bad" : "watch"} />
    <div>
      <h2>Cash Allocation Conflict</h2>
      {/* A line break after the minus sign would make an overdrawn pool read as positive. */}
      <p>{text.split(/(−₹\S+ Cr)/).map((part, index) => index % 2 ? <span key={index} style={{ whiteSpace: "nowrap" }}>{part}</span> : part)}</p>
      <p className="muted">Reduce a claim {current && "here or "}in {claims.filter(([href]) => href !== current).map(([href, name], index) => <span key={href}>
        {index > 0 && " or "}<Link href={href}>{name}</Link></span>)}, or release more working capital in <Link href="/survival">{moduleNames.survival}</Link>.</p>
    </div>
    <div className={styles.shortfall}>
      <span className="eyebrow muted">{overdrawn ? "Overdrawn" : "Below reserve"}</span>
      <strong className={"mono " + (overdrawn ? "bad" : "watch")}>{money(allocation.shortfall)} Cr</strong>
      <span className="muted">short</span>
    </div>
  </section>;
}
