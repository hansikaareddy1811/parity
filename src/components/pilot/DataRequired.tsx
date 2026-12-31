import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { isReady, requirements, type ProfileItem, type Readiness, type Requirement } from "@/lib/readiness";
import styles from "./DataRequired.module.css";

/** One line per source record, with a tick once its figures are verified. */
export function RequirementList({ rows }: { rows: Requirement[] }) {
  return <ul className={styles.list}>
    {rows.map(row => <li key={row.item} data-ready={row.ready}>
      <span aria-hidden>{row.ready ? "✓" : "○"}</span>{row.label}
      <span className="sr-only">{row.ready ? " verified" : " required"}</span>
    </li>)}
  </ul>;
}

/** Link to the first missing record. Every module uses the same wording and destination. */
export function RequirementAction({ rows, className = "btn primary" }: { rows: Requirement[]; className?: string }) {
  const next = rows.find(row => !row.ready);
  return next ? <Link href={next.href} className={className}>
    {next.action} in 00 DATA <ArrowRight size={14} aria-hidden />
  </Link> : null;
}

export function DataRequired({ title, reason, items, readiness, children }: {
  title: string; reason: string; items: readonly ProfileItem[]; readiness: Readiness; children?: ReactNode;
}) {
  const rows = requirements(items, readiness);
  const renewal = items.some(item => readiness[item] === "renewal");
  if (items.every(item => isReady(readiness[item]))) return null;
  return <section className={styles.card} aria-label={title}>
    <div className={styles.badge}><i aria-hidden />{renewal ? "Needs renewal" : "Data required"}</div>
    <h2>{title}</h2>
    <p>{reason}</p>
    <RequirementList rows={rows} />
    <div className={styles.actions}><RequirementAction rows={rows} />{children}</div>
  </section>;
}
