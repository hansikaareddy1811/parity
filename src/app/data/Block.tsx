import type { ReactNode } from "react";
import styles from "./data.module.css";

export function Block({ letter, title, actions, children, id }: {
  letter: string; title: string; actions?: ReactNode; children: ReactNode; id?: string;
}) {
  return (
    <section className="panel" id={id}>
      <div className="section-title">
        <h2><span className={styles.letter}>{letter}</span>{title}</h2>{actions}
      </div>
      {children}
    </section>
  );
}
