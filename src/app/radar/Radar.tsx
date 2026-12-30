"use client";

import { useCallback, useState } from "react";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { Instrument } from "@/components/three/Instrument";
import type { HealthInstrumentProps } from "@/components/three/types";
import Link from "next/link";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ArrowUpRight, ChevronDown, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { SectionTitle } from "@/components/pilot/Panel";
import type { HealthScorecard, IndicatorStatus } from "@/engine/ratios";
import type { RedFlag } from "@/engine/red-flags";
import { covenantMultiple, money, multiple, pct } from "@/lib/format";
import styles from "./radar.module.css";

const groups = {
  liquidity: "Liquidity", solvency: "Solvency", profitability: "Profitability",
  efficiency: "Efficiency", cashFlow: "Cash Flow", debtServicing: "Debt Servicing",
} as const;
type Group = keyof typeof groups;
type Metric = keyof HealthScorecard["ratios"];
const tone = { healthy: "good", watch: "watch", distressed: "bad" };
const signals = { healthy: "Healthy", watch: "Watch", distressed: "Distressed" };
const groupKeys = Object.keys(groups) as Group[];
const headline: Record<Group, Metric> = {
  liquidity: "currentRatio", solvency: "debtToEquity", profitability: "netMarginPct",
  efficiency: "assetTurnover", cashFlow: "freeCashFlow", debtServicing: "dscr",
};
const amounts = (value: number | null) => value === null ? "—" : money(value) + " Cr";
const metrics: Record<Metric, [Group, string, (value: number | null) => string, string]> = {
  currentRatio: ["liquidity", "Current ratio", multiple, "Current assets ÷ current liabilities"],
  quickRatio: ["liquidity", "Quick ratio", multiple, "(Current assets − inventory) ÷ current liabilities"],
  workingCapital: ["liquidity", "Working capital", amounts, "Current assets − current liabilities"],
  debtToEquity: ["solvency", "Debt to equity", multiple, "Total debt ÷ total equity"],
  debtToAssets: ["solvency", "Debt to assets", multiple, "Total debt ÷ total assets"],
  grossMarginPct: ["profitability", "Gross margin", pct, "(Revenue − cost of goods sold) ÷ revenue × 100"],
  operatingMarginPct: ["profitability", "Operating margin", pct, "EBITDA ÷ revenue × 100"],
  netMarginPct: ["profitability", "Net margin", pct, "Net income ÷ revenue × 100"],
  assetTurnover: ["efficiency", "Asset turnover", multiple, "Revenue ÷ total assets"],
  roaPct: ["efficiency", "Return on assets", pct, "Net income ÷ total assets × 100"],
  roePct: ["efficiency", "Return on equity", pct, "Net income ÷ total equity × 100"],
  operatingCashFlow: ["cashFlow", "Operating cash flow", amounts, "Net cash from operating activities in the cash flow statement"],
  freeCashFlow: ["cashFlow", "Free cash flow", amounts, "Operating cash flow − capital spending"],
  monthlyCashBurn: ["cashFlow", "Monthly cash burn", amounts, "Annual free cash deficit ÷ 12, floored at zero"],
  interestCoverage: ["debtServicing", "Interest coverage", multiple, "EBITDA ÷ interest expense"],
  dscr: ["debtServicing", "DSCR", multiple, "Operating cash flow ÷ (monthly loan payments × 12)"],
};

function StatusTag({ status }: { status: IndicatorStatus }) {
  return (
    <span className={`${styles.tag} ${tone[status]}`}>
      <span className="dot" /><span className={styles.statusLabel}>{signals[status]}</span>
    </span>
  );
}

// The dial shows one of three categorical positions, not an invented numerical score.
const dials = {
  distressed: { rotation: -53, inset: "86%" },
  watch: { rotation: 0, inset: "50%" },
  healthy: { rotation: 53, inset: "14%" },
};
function Dial({ status }: { status: IndicatorStatus }) {
  const dial = dials[status];
  return (
    <svg viewBox="0 0 120 66" aria-hidden className={`${styles.dial} ${tone[status]}`} fill="none">
      <path d="M6 60 A54 54 0 0 1 114 60" stroke="var(--line)" strokeWidth="10" pathLength="48" strokeDasharray=".63 .37" />
      <path d="M6 60 A54 54 0 0 1 114 60" stroke="currentColor" strokeWidth="10" pathLength="48.0"
        strokeDasharray=".63 .37" style={{ clipPath: `inset(0 ${dial.inset} 0 0)` }} />
      <path d="M16 60 A44 44 0 0 1 104 60" stroke="var(--line)" />
      <g transform={`rotate(${dial.rotation} 60 60)`}>
        <path d="M60 13 L62 60 H58 Z" fill="var(--ink)" />
        <circle cx="60" cy="60" r="4.3" fill="var(--ink)" />
        <circle cx="60" cy="60" r="1.5" fill="var(--paper)" />
      </g>
    </svg>
  );
}

function Scorecards({ indicators, onSelect, onHover, hovered }: HealthInstrumentProps) {
  return (
    <section className={styles.scorecards} aria-label="Financial health scorecard">
      {indicators.map(({ name, value, status }, index) => {
        const [, label] = metrics[headline[groupKeys[index]!]];
        return (
          <article key={name} data-status={status} data-active={hovered === index}
            onPointerEnter={() => onHover(index)} onPointerLeave={() => onHover(null)}>
            <h2>{name}</h2>
            <div className={styles.reading}>{value}</div>
            <div className={styles.measure}>{label}</div>
            <div className={styles.tileFoot}><StatusTag status={status} /><Dial status={status} /></div>
            <button type="button" className={styles.inspect} aria-label={"Inspect " + name + " ratios"}
              onFocus={() => onHover(index)} onBlur={() => onHover(null)} onClick={() => onSelect(index)} />
          </article>
        );
      })}
    </section>
  );
}

const actions: Record<string, string> = {
  "liquidity-crunch": "Unlock cash",
  "debt-service-stress": "Restructure debt",
  "negative-operating-cash-flow": "Test runway",
  "excessive-borrowing": "Model paydown",
  "net-margin": "Review returns",
  "underperforming-capital": "Evaluate exits",
};

function FlagFeed({ flags }: { flags: RedFlag[] }) {
  const [filter, setFilter] = useState<"all" | RedFlag["severity"]>("all");
  const visible = flags.filter((flag) => filter === "all" || flag.severity === filter);
  return (
    <section className="panel" aria-label="Red flag feed">
      <SectionTitle title="Red Flag Feed" count={flags.length}>
        <div className="tabs" role="group" aria-label="Filter flags">
          {(["all", "critical", "warning"] as const).map((item) => (
            <button key={item} aria-pressed={item === filter} onClick={() => setFilter(item)}>
              {item === "all" ? "All" : item === "critical" ? "Critical" : "Warning"}
            </button>
          ))}
        </div>
      </SectionTitle>
      <div className={`${styles.flagRow} ${styles.head} eyebrow muted`} aria-hidden>
        <span>Problem</span><span>Financial evidence</span><span>Business impact</span><span>Recommended action</span>
      </div>
      {visible.map((flag) => (
        <article className={styles.flagRow} key={flag.id}>
          <div className={styles.problem}>
            {flag.severity === "critical" ? <TriangleAlert className="bad" size={18} /> : <CircleAlert className="watch" size={18} />}
            <div>
              <strong>{flag.problem}</strong>
              <div className="eyebrow muted">{flag.severity}</div>
            </div>
          </div>
          <p className={styles.evidence}>{flag.evidence}</p>
          <p className={styles.impact}>{flag.impact}</p>
          <Link href={"/" + flag.targetModule} className="btn" title={flag.action}>
            {actions[flag.id]} <ArrowUpRight size={14} aria-hidden />
          </Link>
        </article>
      ))}
      {!visible.length && <p className="muted p-5">No flags at this severity.</p>}
    </section>
  );
}

function Formula({ label, formula }: { label: string; formula: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger className={styles.formula} aria-label={`Formula for ${label}`}
        onClick={() => setOpen(true)} onBlur={() => setOpen(false)}>
        <Info size={14} />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className={styles.tip} sideOffset={6} collisionPadding={12}>
          {formula}<Tooltip.Arrow fill="var(--ink)" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function RatioLedger({ score, group, setGroup, dscr }: {
  dscr: string;
  score: HealthScorecard; group: string; setGroup: (group: string) => void;
}) {
  return (
    <section className="panel" id="ratio-ledger" tabIndex={-1} aria-label="Financial ratios">
      <SectionTitle title="Financial Ratio Ledger">
        <label className={styles.groupPicker}>
          <select aria-label="Filter ratios" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="all">All indicators</option>
            {groupKeys.map((key) => <option key={key} value={key}>{groups[key]}</option>)}
          </select>
          <ChevronDown aria-hidden size={14} />
        </label>
      </SectionTitle>
      <Tooltip.Provider delayDuration={100}>
        <div className="table-scroll">
          <table className={`ledger ${styles.ratios}`}>
            <thead><tr><th>Indicator</th><th className="left">Metric</th><th>Value</th><th>Indicator status</th></tr></thead>
            <tbody>
              {(Object.keys(metrics) as Metric[]).map((key) => {
                const [category, label, format, formula] = metrics[key];
                if (group !== "all" && category !== group) return null;
                const description = key === "dscr" && score.dscrBasis === "ebitdaMinusCapex"
                  ? "(EBITDA − capital spending) ÷ annual debt service" : formula;
                return (
                  <tr key={key}>
                    <td>{groups[category]}</td>
                    <td className="left">{label} <Formula label={label} formula={description} /></td>
                    <td>{key === "dscr" ? dscr : format(score.ratios[key])}</td>
                    <td><StatusTag status={score.indicators[category]} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Tooltip.Provider>
    </section>
  );
}

export function Radar(props: { score: HealthScorecard; flags: RedFlag[] }) {
  const { isDemo, computed } = useSandbox();
  const score = isDemo ? computed.scorecard : props.score;
  const term = isDemo ? computed.debt.covenants.find(c => c.metric === "DSCR") : undefined;
  const dscr = term ? covenantMultiple(score.ratios.dscr, term.threshold, term.afterStatus === "breach" ? term.operator : undefined)
    : multiple(score.ratios.dscr);
  const flags = isDemo ? computed.flags : props.flags;
  const [group, setGroup] = useState("all");
  const [hovered, onHover] = useState<number | null>(null);
  const onSelect = useCallback((index: number) => {
    setGroup(groupKeys[index]!);
    const ledger = document.getElementById("ratio-ledger");
    ledger?.focus({ preventScroll: true });
    ledger?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [setGroup]);
  const indicators = groupKeys.map(key => {
    const metric = headline[key];
    const format = metrics[metric][2];
    const value = score.ratios[metric];
    return { name: groups[key], value: metric === "freeCashFlow" ? money(value) : metric === "dscr" ? dscr : format(value), status: score.indicators[key] };
  });
  const data = { indicators, hovered, onHover, onSelect, level: isDemo && computed.isSolved };
  return <>
    <div className={styles.instrumentTray}>
      <Instrument kind="health" data={data} />
      <Scorecards {...data} />
    </div>
    <FlagFeed flags={flags} />
    <RatioLedger dscr={dscr} score={score} group={group} setGroup={setGroup} />
  </>;
}
