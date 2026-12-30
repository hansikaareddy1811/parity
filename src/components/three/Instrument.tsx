"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, MousePointer2 } from "lucide-react";
import { CanvasBoundary, useInstrumentMode } from "./CanvasBoundary";
import type { InstrumentProps } from "./types";
import styles from "./instrument.module.css";

function Skeleton() {
  return <div className={styles.skeleton} aria-hidden>{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>;
}

const Viewport = dynamic(() => import("./InstrumentCanvas"), { ssr: false, loading: Skeleton });
const status = { healthy: "Healthy", watch: "Watch", distressed: "Distressed" };

function Drawing(props: InstrumentProps) {
  if (props.kind === "health") {
    const { indicators, onHover, onSelect } = props.data;
    return (
      <div className={styles.elevation} data-fallback="health">
        {indicators.map(({ name, value, status: state }, index) =>
          <button type="button" key={name} data-state={state} aria-label={name + " · " + value + " · " + status[state]}
            onClick={() => onSelect(index)} onFocus={() => onHover(index)} onBlur={() => onHover(null)}
            onPointerEnter={() => onHover(index)} onPointerLeave={() => onHover(null)}>
            <span>{String(index + 1).padStart(2, "0")}</span>
          </button>)}
      </div>
    );
  }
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
  const health = props.kind === "health";
  const active = health && props.data.hovered !== null ? props.data.indicators[props.data.hovered] : null;
  const interactive = mode === "live" && !lost;
  return (
    <section className={styles.frame} data-instrument={props.kind} data-level={props.data.level} data-hovered={!!active}
      aria-label={health ? "Financial health alignment" : "Debt equilibrium"}>
      <div className={styles.axes} aria-hidden><i /><i /></div>
      <div className={styles.stage} aria-hidden={!health}>
        {mode === "pending" ? <Skeleton /> : interactive ?
          <CanvasBoundary fallback={drawing}><Viewport {...props} onLoss={onLoss} /></CanvasBoundary> : drawing}
      </div>
      <div className={styles.legend} aria-hidden>
        <span className={styles.caption}>{health ? props.data.level ? "Mission complete" : "Health alignment" : "Debt equilibrium"}</span>
        {health ? <div className={styles.key}>
          <span><i className="good" />Healthy</span>
          <span><i className="watch" />Watch</span>
          <span><i className="bad" />Distressed</span>
        </div> : <div className={styles.coverage}>DSCR <b>{props.data.beforeLabel}</b>
          <ArrowRight size={13} /> <b>{props.data.afterLabel}</b></div>}
      </div>
      {health && (active
        ? <div className={styles.hud}>{active.name} · {active.value} · {status[active.status]}</div>
        : <div className={styles.hint}><MousePointer2 size={13} /> Select a block to inspect ratios</div>)}
    </section>
  );
}
