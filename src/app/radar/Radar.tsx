"use client";

import { useState } from "react";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { PrecisionDatumRail } from "@/components/radar/PrecisionDatumRail";
import { pillars as groups, railReadings, type RailReading } from "@/lib/datum-rail";
import Link from "next/link";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ArrowUpRight, ChevronDown, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { SectionTitle } from "@/components/pilot/Panel";
import type { HealthScorecard, IndicatorStatus } from "@/engine/ratios";
import type { RedFlag } from "@/engine/red-flags";
import { money, multiple, pct } from "@/lib/format";
import styles from "./radar.module.css";

type Group = keyof typeof groups;
type Metric = keyof HealthScorecard["ratios"];
const tone = { healthy: "good", watch: "watch", distressed: "bad" };
const signals = { healthy: "Healthy", watch: "Watch", distressed: "Distressed" };
const groupKeys = Object.keys(groups) as Group[];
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

export function Radar(props: { score: HealthScorecard; flags: RedFlag[]; readings: RailReading[] }) {
  const { isDemo, computed } = useSandbox();
  const score = isDemo ? computed.scorecard : props.score;
  const readings = isDemo
    ? railReadings(score, computed.base.statement, computed.debt, computed.refinancedPrincipal)
    : props.readings;
  const dscr = readings.find(row => row.id === "debtServicing")!.live;
  const flags = isDemo ? computed.flags : props.flags;
  const [group, setGroup] = useState("all");
  return <>
    <PrecisionDatumRail readings={readings} solved={isDemo && computed.isSolved} onSelect={setGroup} />
    <FlagFeed flags={flags} />
    <RatioLedger dscr={dscr} score={score} group={group} setGroup={setGroup} />
  </>;
}
