"use client";

import { ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, CircleAlert, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { SectionTitle } from "@/components/pilot/Panel";
import type { IndicatorStatus } from "@/engine/ratios";
import { analyzeTrends, trendMetrics, type TrendAnalysis, type TrendChange, type TrendMetric, type TrendYear } from "@/engine/trends";
import { money, num, pct } from "@/lib/format";
import type { HistoryPeriod } from "@/lib/prepare-workspace";
import { modules } from "@/ai/copilot-reply";
import { patternEvidence, patternTitle, tableMetrics, trendDelta, trendLabels, trendNotes, trendPct } from "@/lib/trend-copy";
import styles from "./trends.module.css";

const amount = (metric: TrendMetric, value: number | null) => value === null ? "—"
  : trendMetrics[metric].unit === "amount" ? money(value) : trendMetrics[metric].unit === "percent" ? pct(value) : num(value) + "×";

function Movement({ metric, change }: { metric: TrendMetric; change: TrendChange | null }) {
  if (!change) return <span className="muted">—</span>;
  const Icon = { up: ArrowUp, down: ArrowDown, flat: ArrowRight }[change.direction];
  const tone = change.favourable === null ? "" : change.favourable ? "good" : "bad";
  const word = change.favourable === null ? "Steady" : change.favourable ? "Better" : "Worse";
  return <span className={styles.movement}>
    <Icon size={14} className={tone} aria-hidden />
    <span className="sr-only">{trendLabels[metric]} is {change.direction === "flat" ? "flat" : change.direction}. </span>{word}
  </span>;
}

function Comparison({ years }: { years: TrendYear[] }) {
  const last = years.at(-1)!;
  return <div className="table-scroll" role="region" aria-label="Multi-year comparison" tabIndex={0}>
    <table className={"ledger " + styles.table}>
      <caption className="sr-only">Verified annual figures in INR crores with change from the previous year</caption>
      <thead><tr>
        <th scope="col">Metric</th>
        {years.map(year => <th scope="col" key={year.label}>{year.label}</th>)}
        <th scope="col">Change</th><th scope="col">YoY %</th><th scope="col" className="left">Trend</th>
      </tr></thead>
      <tbody>
        {tableMetrics.map(metric => {
          const change = last.changes?.[metric] ?? null;
          return <tr key={metric} data-metric={metric}>
            <th scope="row">{trendLabels[metric]}</th>
            {years.map(year => <td key={year.label}>{amount(metric, year.values[metric])}</td>)}
            <td>{change ? trendDelta(metric, change).replace(/ Cr$/, "") : "—"}</td>
            <td title={change && change.pct === null ? "No percentage when the earlier figure is zero or negative" : undefined}>
              {change ? trendPct(change) ?? "n/m" : "—"}</td>
            <td className="left"><Movement metric={metric} change={change} /></td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

type Series = { name: string; values: (number | null)[]; second?: boolean };
const W = 320;
const H = 116;

/** Position marks only. Every plotted figure comes from the trend engine. */
function Chart({ title, unit, years, series, format, zero }: {
  title: string; unit: string; years: TrendYear[]; series: Series[]; format: (value: number) => string; zero?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const known = series.flatMap(row => row.values).filter(value => value !== null);
  if (series.every(row => row.values.filter(value => value !== null).length < 2)) return <figure className={styles.chart}>
    <figcaption><strong>{title}</strong><span className="muted">{unit}</span></figcaption>
    <p className={styles.missing}>Needs this figure in at least two verified years.</p>
  </figure>;
  const low = Math.min(...known, ...(zero ? [0] : []));
  const high = Math.max(...known, ...(zero ? [0] : []));
  const range = high - low || Math.abs(high) || 1;
  const x = (index: number) => years.length === 1 ? W / 2 : 14 + index * (W - 28) / (years.length - 1);
  const y = (value: number) => 12 + (high - value) / range * (H - 24);
  // A missing year breaks the line. It is never drawn through.
  const path = (values: Series["values"]) => values.map((value, index) => value === null ? ""
    : (index && values[index - 1] !== null ? "L" : "M") + x(index).toFixed(1) + " " + y(value).toFixed(1)).join(" ");
  const shown = active ?? years.length - 1;
  return <figure className={styles.chart} data-chart={title}>
    <figcaption><strong>{title}</strong><span className="muted">{unit}</span></figcaption>
    <div className={styles.legend} aria-hidden>
      {series.map(row => <span key={row.name}><i data-second={row.second} />{row.name}
        <b className="mono">{row.values[shown] == null ? "—" : format(row.values[shown])}</b></span>)}
      <span className={"mono muted " + styles.when}>{years[shown]!.label}</span>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" onPointerLeave={() => setActive(null)}
      aria-label={title + ". " + series.map(row => row.name + " " + years.map((year, i) => year.label + " " + (row.values[i] == null ? "unavailable" : format(row.values[i]!))).join(", ")).join(". ")}>
      {[12, H / 2, H - 12].map(line => <line key={line} x1="0" x2={W} y1={line} y2={line} className={styles.grid} />)}
      {zero && low < 0 && high > 0 && <line x1="0" x2={W} y1={y(0)} y2={y(0)} className={styles.zero} />}
      {zero && low < 0 && high > 0 && <text x={W} y={y(0) - 4} textAnchor="end" className={styles.tick}>0</text>}
      {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2={H} className={styles.cursor} />}
      {series.map(row => <g key={row.name} data-second={row.second} className={styles.series}>
        <path d={path(row.values)} />
        {row.values.map((value, index) => value === null ? null : <circle key={index} cx={x(index)} cy={y(value)} r="4" />)}
      </g>)}
      {years.map((year, index) => <rect key={year.label} x={x(index) - (W / years.length) / 2} width={W / years.length} y="0" height={H}
        fill="transparent" onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)} />)}
    </svg>
    <div className={styles.axis} aria-hidden>{years.map(year => <span key={year.label}>{year.label}</span>)}</div>
  </figure>;
}

const grades = ["A", "B", "C", "D", "F"] as const;
const tones: Record<IndicatorStatus, string> = { healthy: "good", watch: "watch", distressed: "bad" };
function Grades({ years }: { years: TrendYear[] }) {
  return <figure className={styles.chart} data-chart="Distress grade">
    <figcaption><strong>Distress grade</strong><span className="muted">A to F</span></figcaption>
    <ol className={styles.grades}>
      {years.map(year => {
        const counts = (["distressed", "watch", "healthy"] as const).map(status =>
          [status, Object.values(year.indicators).filter(value => value === status).length] as const);
        return <li key={year.label}>
          <div className={styles.ladder} aria-hidden>{grades.map(grade => <span key={grade} data-active={grade === year.distressGrade}>{grade}</span>)}</div>
          <span className="sr-only">{year.label} {year.distressGrade ? "grade " + year.distressGrade : "not graded"}. </span>
          <div className={styles.counts}>{year.distressGrade ? counts.filter(([, count]) => count).map(([status, count]) =>
            <span key={status}><span className={"dot " + tones[status]} />{count}<span className="sr-only"> {status}</span></span>) : <span className="muted">Not graded</span>}</div>
          <span className={"mono " + styles.year}>{year.label}</span>
        </li>;
      })}
    </ol>
    <p className={styles.key}><span><span className="dot bad" />Distressed</span><span><span className="dot watch" />Watch</span><span><span className="dot good" />Healthy</span> pillars</p>
  </figure>;
}

function Patterns({ trends }: { trends: TrendAnalysis }) {
  const latest = trends.years.at(-1)!;
  if (!latest.changes) return null;
  return <div className={styles.patterns} aria-label="Emerging risks" role="group">
    <h3 className="eyebrow">Emerging risks · {trends.years.at(-2)!.label} to {latest.label}</h3>
    {trends.patterns.map(pattern => <article key={pattern.id} data-pattern={pattern.id}>
      {pattern.severity === "critical" ? <TriangleAlert size={17} className="bad" aria-label="Critical" /> : <CircleAlert size={17} className="watch" aria-label="Warning" />}
      <div>
        <strong>{patternTitle(pattern)}</strong>
        {pattern.intervals > 1 && <span className={styles.streak}>Since {pattern.since}</span>}
        <p>{patternEvidence(pattern, latest)}</p>
      </div>
      <Link className="btn" href={modules[pattern.targetModule][0]}>{modules[pattern.targetModule][1]} <ArrowUpRight size={13} aria-hidden /></Link>
    </article>)}
    {!trends.patterns.length && <p className={styles.clear}><span className="dot good" />None of the five emerging-risk patterns appears in this comparison.</p>}
  </div>;
}

export function Trends({ history, isDemo }: { history: HistoryPeriod[]; isDemo: boolean }) {
  const all = useMemo(() => analyzeTrends(history), [history]);
  const [selected, select] = useState("");
  const labels = all.years.map(year => year.label);
  const through = labels.includes(selected) ? selected : labels.at(-1);
  // An earlier selection is read as of that close. Later years never enter it.
  const trends = useMemo(() => through === labels.at(-1) ? all
    : analyzeTrends(history.slice(0, history.findIndex(row => row.label === through) + 1)), [all, history, labels, through]);
  if (!labels.length) return null;
  if (labels.length === 1) return <section className={"panel " + styles.single} id="trends" aria-label="Historical trends">
    <span className="dot" />
    <p>Only {labels[0]} is on file. Historical trends open when you confirm a second full year.{all.excluded.length > 0 && " " + all.excluded.join(", ") + " does not cover a full year."}</p>
    {!isDemo && <Link href="/data">Add another year <ArrowUpRight size={13} aria-hidden /></Link>}
  </section>;
  const { years } = trends;
  const values = (metric: TrendMetric) => years.map(year => year.values[metric]);
  const notes = trendNotes(trends);
  return <section className="panel" id="trends" tabIndex={-1} aria-label="Historical trends">
    <SectionTitle title="Historical Trends">
      <div className={styles.through}>
        <span className="eyebrow muted">Through</span>
        <div className="tabs" role="group" aria-label="Compare years through">
          {labels.map(label => <button key={label} aria-pressed={label === through} onClick={() => select(label)}>{label}</button>)}
        </div>
      </div>
    </SectionTitle>
    <Patterns trends={trends} />
    <Comparison years={years} />
    {years.length > 1 && <div className={styles.charts}>
      <Chart title="Margins" unit="% of revenue" years={years} format={value => pct(value)} zero
        series={[{ name: "Operating", values: values("operatingMarginPct") }, { name: "Net", values: values("netMarginPct"), second: true }]} />
      <Chart title="Debt and revenue" unit="First year = 100" years={years} format={value => num(value, 1)}
        series={[{ name: "Debt", values: years.map(year => year.index.totalDebt) }, { name: "Revenue", values: years.map(year => year.index.revenue), second: true }]} />
      <Chart title="Working capital" unit="₹ Cr" years={years} format={value => money(value)} zero
        series={[{ name: "Working capital", values: values("workingCapital") }]} />
      <Grades years={years} />
    </div>}
    <div className={styles.notes}>
      <p>{isDemo ? "Synthetic verified closes. Simulation controls do not change this history." : "Verified closes from 00 DATA. A confirmed year stays on file when you add another."}</p>
      {notes.map(note => <p key={note}>{note}</p>)}
    </div>
  </section>;
}
