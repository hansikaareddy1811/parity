"use client";

import Link from "next/link";
import { ArrowRight, ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { Pillar, RailReading } from "@/lib/datum-rail";
import styles from "./PrecisionDatumRail.module.css";

const destinations = { "/survival": "02 SURVIVAL", "/capital": "03 CAPITAL", "/debt": "04 DEBT LAB" };
const compactMetrics: Record<Pillar, string> = {
  liquidity: "Current ratio", solvency: "Debt to equity", profitability: "Net margin",
  efficiency: "Asset turns", cashFlow: "FCF ₹ Cr", debtServicing: "DSCR",
};
const grades = { healthy: "Healthy", watch: "Watch", distressed: "Distressed" };
const ticks = Array.from({ length: 21 }, (_, i) => {
  const w = i % 5 === 0 ? 15 : i % 2 === 0 ? 8 : 4;
  return "M-11 " + (i * 7) + "h-" + w + "M11 " + (i * 7) + "h" + w;
}).join("");


// Scoped to this instrument so the hardware finish never affects the surrounding ledgers.
const hardwareStyles = `
.${styles.rail}[data-instrument] {
  --bezel: 8px;
  --brushed: repeating-linear-gradient(0deg, #fff2 0 1px, transparent 1px 3px),
    linear-gradient(#BFA374, #9C7E4C 52%, #BFA374);
  background: transparent;
  border: 0;
}
.${styles.rail} header { color: var(--ink); }
.${styles.rail} .${styles.title} > span { color: var(--muted); opacity: 1; }
.${styles.rail} .${styles.chassis} {
  padding: var(--bezel);
  background: #1A1816;
  box-shadow: inset 0 0 0 1px #A6895B, inset 0 2px 0 #504631;
  color: #241C13;
}
.${styles.rail} .${styles.chassis}::before, .${styles.rail} .${styles.chassis}::after { content: none; }
.${styles.chassis} .${styles.bank} {
  background:
    repeating-linear-gradient(0deg, #895E2D0A 0 1px, transparent 1px 4px),
    repeating-linear-gradient(179.7deg, transparent 0 6px, #FFF8E936 7px, transparent 8px 13px),
    linear-gradient(#EFE5D4, #E4D6BE);
  box-shadow: inset 0 2px 5px #36221138, inset 0 0 28px #6447212B;
}
.${styles.chassis} .${styles.channel} { color: #241C13; }
.${styles.chassis} .${styles.channel}:focus-visible { outline-color: #241C13; }
.${styles.chassis} .${styles.plate} {
  position: relative;
  background: var(--brushed);
  color: #21190E;
  border: 1px solid #8C7043;
  box-shadow: inset 0 1px #F5DEAE, inset 0 -1px #715632, 0 1px 2px #482F1633;
  text-shadow: 0 1px #FFF4CD66;
  font-size: clamp(9px, .89cqi, 10px);
  letter-spacing: .035em;
}
.${styles.chassis} .${styles.plate}::before, .${styles.chassis} .${styles.plate}::after {
  content: ""; position: absolute; left: 4px; top: calc(50% - 1.5px);
  width: 3px; height: 3px; border-radius: 50%;
  background: #66502D; box-shadow: 0 1px #F7DBA5;
}
.${styles.chassis} .${styles.plate}::after { left: auto; right: 4px; }
.${styles.chassis} .${styles.channel}[aria-pressed="true"] .${styles.plate} {
  background: linear-gradient(#E6CD9D, #BD9B64, #DEC28D);
}
.${styles.chassis} .${styles.slot} {
  position: relative; width: 11px; border: 0; background: #221D18;
  outline-color: #A28555;
  box-shadow: inset 0 2px 6px rgba(0,0,0,0.65), 0 1px 1px #FFF4DC;
}
.${styles.chassis} .${styles.slot}::after {
  content: ""; position: absolute; inset: 0; width: 100%; opacity: .95;
  background: linear-gradient(90deg, transparent, var(--signal) 40% 60%, transparent);
  clip-path: inset(min(50%, 100% - var(--cap-position)) 0 min(50%, var(--cap-position)));
  transition: clip-path 700ms cubic-bezier(0.22, 1, 0.36, 1);
}
.${styles.chassis} .${styles.knob} { filter: drop-shadow(0 2px 2px #2C1A0970); }
.${styles.chassis} .${styles.datum} {
  transform: translateY(-50%); height: 18px;
  display: flex; align-items: center; color: #251A0C; background: var(--brushed);
  box-shadow: inset 0 1px #E9CFA0, inset 0 -1px #73572B, 0 2px 3px #442A1252;
}
.${styles.chassis} .${styles.datum}::before, .${styles.chassis} .${styles.datum}::after {
  content: ""; flex: 1; height: 12px;
  background:
    repeating-linear-gradient(90deg, #513D24 0 1px, transparent 1px 40px) left top / 100% 7px no-repeat,
    repeating-linear-gradient(90deg, #513D24 0 1px, transparent 1px 8px) left top / 100% 3px no-repeat,
    repeating-linear-gradient(90deg, #513D24 0 1px, transparent 1px 8px) left bottom / 100% 3px no-repeat;
}
.${styles.chassis} .${styles.datum}::after { transform: scaleX(-1); }
.${styles.chassis} .${styles.datum} strong {
  text-align: center; font: 600 clamp(7.5px, .73cqi, 10px)/1 var(--font-figures);
  margin-inline: 5px; text-shadow: 0 1px #F5DBA680;
}
.${styles.chassis} .${styles.channel}::after {
  top: auto; bottom: -16px; height: 25px; left: calc(50% - .5px);
  background: #A6895B;
}
.${styles.chassis} .${styles.channel}[aria-pressed="true"]::after {
  border: 0; width: 1px; background: #E5BC74; box-shadow: 0 0 3px #BC924C;
}
.${styles.rail} .${styles.cards} {
  padding-inline: calc(var(--bezel) + 1px);
  margin-top: 7px;
  border-block: 1px solid var(--metal);
  background: var(--paper);
}
.${styles.rail} .${styles.details} { color: var(--ink); overflow-wrap: anywhere; border-top: 0; }
.${styles.rail} .${styles.details} > * { min-width: 0; }
@container (max-width: 1070px) {
  .${styles.chassis} .${styles.datum} strong { max-width: 68px; font-size: 7.2px; }
}
@container (max-width: 880px) {
  .${styles.chassis} .${styles.plate} span { display: none; }
  .${styles.chassis} .${styles.plate} abbr { display: inline; }
}
@container (max-width: 670px) {
  .${styles.chassis} .${styles.datum} strong { font-size: 6.6px; max-width: 60px; transform: scaleX(.8); }
  .${styles.chassis} .${styles.channel}::after { height: 22px; }
}
@media (prefers-reduced-motion: reduce) {
  .${styles.chassis} .${styles.slot}::after { transition: none; }
}
`;

function Fader({ position }: { position: number }) {
  const bronze = useId();
  return <span className={styles.track} aria-hidden style={{ "--cap-position": position + "%" } as CSSProperties}>
    <svg className={styles.ticks} viewBox="-27 -1 54 142" preserveAspectRatio="none" fill="none">
      <path d={ticks} stroke="currentColor" shapeRendering="crispEdges" />
    </svg>
    <span className={styles.slot}/>
    <svg viewBox="0 0 52 26" className={styles.knob} style={{ bottom: "var(--cap-position)" }}>
      <defs>
        <linearGradient id={bronze} x2="0" y2="1">
          <stop stopColor="#FAE5BB"/><stop offset=".13" stopColor="#B99A64"/>
          <stop offset=".22" stopColor="#E0C492"/><stop offset=".61" stopColor="#AE8951"/>
          <stop offset=".81" stopColor="#C5A573"/><stop offset=".87" stopColor="#75572F"/>
          <stop offset="1" stopColor="#47341E"/>
        </linearGradient>
      </defs>
      <path d="M3 1H49L51 3V23L49 25H3L1 23V3Z" fill={"url(#" + bronze + ")"} stroke="#44331D"/>
      <path d="M3 2.5H49M2.5 4V21M49.5 4V21" stroke="#FFF0C9" strokeOpacity=".6"/>
      <path d="M5 9H16M5 13H16M5 17H16M36 9H47M36 13H47M36 17H47" stroke="#5D4222"/>
      <path d="M5 10H16M5 14H16M5 18H16M36 10H47M36 14H47M36 18H47" stroke="#F9DFAD"/>
      <circle cx="26" cy="13" r="7.5" fill="#1A1816" stroke="#E8CA94"/>
      <circle cx="26" cy="13" r="4.8" fill="var(--signal)" stroke="#F4EFE6" strokeWidth=".65"
        style={{ filter: "drop-shadow(0 0 2px var(--signal))" }}/>
      <circle cx="24.7" cy="11.3" r="1.35" fill="#fff" opacity=".72"/>
    </svg>
  </span>;
}

function Telemetry({ row, close }: { row: RailReading; close: () => void }) {
  return <div className={styles.details} data-status={row.status}>
    <div>
      <span className={styles.caption}>{row.name} · {grades[row.status]}</span>
      <h3>{row.metric}</h3>
      <div className="font-mono">{row.live}{row.id === "cashFlow" && row.live !== "—" && " Cr"} vs {row.threshold} parity</div>
      <strong className={styles.delta}>{row.gap}</strong>
    </div>
    <dl>
      {row.inputs.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
    <div>
      <span className={styles.caption}>Turnaround lever</span>
      <p>{row.lever}</p>
      <Link href={row.href} className="btn">Open {destinations[row.href]} <ArrowRight size={14} aria-hidden /></Link>
    </div>
    <button type="button" onClick={close} className="icon-button" aria-label="Close pillar details"><X size={16} /></button>
  </div>;
}

export function PrecisionDatumRail({ readings, solved, onSelect }: {
  readings: RailReading[]; solved: boolean; onSelect: (group: Pillar | "all") => void;
}) {
  // Keep the last reading mounted until the grid has finished closing.
  const [last, setLast] = useState<Pillar>("liquidity");
  const [open, setOpen] = useState(false);
  const selectedPillar = open ? last : null;
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const previous = useRef(solved);

  // A rescue clears the mission objectives. Individual ratios can still be below parity.
  useEffect(() => {
    const completed = solved && !previous.current;
    previous.current = solved;
    if (!completed || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = requestAnimationFrame(() => setSweeping(true));
    const stop = window.setTimeout(() => setSweeping(false), 820);
    return () => { cancelAnimationFrame(start); clearTimeout(stop); };
  }, [solved]);

  useEffect(() => {
    if (!selectedPillar) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      setOpen(false);
      onSelect("all");
      if (document.getElementById("pillar-details")?.contains(document.activeElement)) trigger.current?.focus();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [selectedPillar, onSelect]);

  function controls(id: Pillar) {
    const active = selectedPillar === id;
    return {
      "aria-pressed": active, "aria-expanded": active, "aria-controls": "pillar-details",
      onClick(event: React.MouseEvent<HTMLButtonElement>) {
        trigger.current = event.currentTarget;
        setLast(id);
        setOpen(!active);
        onSelect(active ? "all" : id);
      },
    };
  }

  const sweep = solved && sweeping;
  return <section className={styles.rail + " tabular-nums"} data-instrument="health" data-level={solved}
    data-sweeping={sweep} aria-label="Precision Datum Rail">
    <style>{hardwareStyles}</style>
    <header className="flex flex-wrap items-center justify-between gap-3 pb-3">
      <div className={styles.title}>
        <h2>Health alignment</h2>
        <span>{sweep ? "Rescue complete // calibrating" : "Precision Datum Engine // Metric Equilibrium"}</span>
      </div>
      <div className={styles.legend}>
        {Object.entries(grades).map(([grade, label]) => <span data-status={grade} key={grade}><i/>{label}</span>)}
      </div>
    </header>
    <div className="overflow-x-auto">
      <div className="min-w-[536px]">
        <div className={styles.chassis}>
          {["top-0 left-0", "top-0 right-0 -scale-x-100", "bottom-0 left-0 -scale-y-100", "bottom-0 right-0 scale-[-1]"].map(corner =>
            <svg aria-hidden key={corner} width="24" height="24" className={"pointer-events-none absolute z-10 " + corner}>
              <path d="M1 1H23V4L19 7H7V19L4 23H1Z" fill="#AE905E" stroke="#785C33"/>
              <path d="M2 22V2H22" fill="none" stroke="#DDC390"/>
              <circle cx="4.5" cy="4.5" r="1.6" fill="#604624" stroke="#EDD5AA" strokeWidth=".6"/>
            </svg>)}
          <div className={styles.bank + " grid grid-cols-6"}>
            {readings.map((row, i) => <button key={row.id} className={styles.channel} type="button"
              data-pillar={row.id} data-status={row.status} data-position={row.position}
              aria-label={row.name + " fader, " + row.metric + " " + row.live + (row.id === "cashFlow" ? " Cr" : "") + ", " + grades[row.status]} {...controls(row.id)}>
              <span className={styles.plate}><span>{row.name}</span><abbr>{row.short}</abbr></span>
              <Fader position={sweep ? Math.max(row.position, 92 - i * 3) : row.position}/>
              <span className={styles.state}><i/>{grades[row.status]}</span>
            </button>)}
            <div className={styles.datum} aria-hidden>
              <strong>Parity Datum {"//"} Equilibrium</strong>
            </div>
          </div>
        </div>
        <div className={styles.cards + " grid grid-cols-6"}>
          {readings.map(row => <article key={row.id} data-status={row.status}>
            <button type="button" aria-label={"Inspect " + row.name + " ratios"} {...controls(row.id)}>
              <span className={styles.cardName}>{row.name}<ChevronDown aria-hidden size={14}/></span>
              <span className={styles.value}>{row.live}</span>
              <span className={styles.compactValue}>{row.live.replace("₹", "")}</span>
              <span className={styles.compactMetric}>{compactMetrics[row.id]}</span>
              <span className={styles.metric}>{row.metric}{row.id === "cashFlow" && " · Cr"}</span>
            </button>
          </article>)}
        </div>
      </div>
    </div>
    <div className={styles.drawer} id="pillar-details" data-open={!!selectedPillar} inert={!selectedPillar}
      role="region" aria-label="Pillar telemetry">
      <div>
        <Telemetry row={readings.find(r => r.id === last)!} close={() => {
          setOpen(false);
          onSelect("all");
          trigger.current?.focus();
        }}/>
      </div>
    </div>
  </section>;
}
