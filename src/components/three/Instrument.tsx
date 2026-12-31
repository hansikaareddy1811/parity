"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight } from "lucide-react";
import { CanvasBoundary, useInstrumentMode } from "./CanvasBoundary";
import type { InstrumentProps } from "./types";
import styles from "./instrument.module.css";

function Skeleton() {
  return <div className={styles.skeleton} aria-hidden>{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>;
}

const Viewport = dynamic(() => import("./InstrumentCanvas"), { ssr: false, loading: Skeleton });

function Drawing(props: InstrumentProps) {
  const { covenants, loans } = props.data;
  return (
    <div className={styles.scale} data-fallback="debt" aria-hidden>
      <div className={styles.stack}>{loans.map(loan => <i key={loan.loanId} style={{ flexGrow: Number(loan.afterPrincipal) }} />)}</div>
      <div className={styles.pivot} />
      <div className={styles.weight} />
      <div className={styles.rings}>{covenants.map(({ afterStatus }, i) =>
        <i key={i} className={afterStatus === "pass" ? "good" : "bad"} />)}</div>
    </div>
  );
}

export function Instrument(props: InstrumentProps) {
  const mode = useInstrumentMode();
  const [lost, setLost] = useState(false);
  const onLoss = useCallback(() => setLost(true), []);
  const drawing = <Drawing {...props} />;
  const interactive = mode === "live" && !lost;
  return (
    <section className={styles.frame} data-instrument={props.kind} data-level={props.data.level}
      aria-label="Debt equilibrium">
      <div className={styles.axes} aria-hidden><i /><i /></div>
      <div className={styles.stage} aria-hidden>
        {mode === "pending" ? <Skeleton /> : interactive ?
          <CanvasBoundary fallback={drawing}><Viewport {...props} onLoss={onLoss} /></CanvasBoundary> : drawing}
      </div>
      <div className={styles.legend} aria-hidden>
        <span className={styles.caption}>Debt equilibrium</span>
        <div className={styles.coverage}>DSCR <b>{props.data.beforeLabel}</b>
          <ArrowRight size={13} /> <b>{props.data.afterLabel}</b></div>
      </div>
    </section>
  );
}
