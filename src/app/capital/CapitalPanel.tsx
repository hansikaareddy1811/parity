"use client";

import { Fragment, useMemo, useOptimistic, useState, useTransition } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowUpRight, ChevronDown, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { updateProjectDecision } from "@/app/actions/capital";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { evaluatePortfolio, type ProjectDTO, type ProjectEvaluation } from "@/engine/capital";
import { money, num, pct } from "@/lib/format";
import styles from "./capital.module.css";

type Decision = ProjectDTO["decision"];
const options = ["continue", "review", "exit"] as const;
const verdictTone = { continue: "good", review: "watch", exit: "bad" };
const filters = ["All", "Performing", "Underperforming"];
const defaultWacc = 12;

function ProjectDetail({ project }: { project: ProjectEvaluation }) {
  return (
    <dl className={styles.details}>
      <div><dt>Target return</dt><dd>{pct(project.expectedReturnPct)}</dd></div>
      <div><dt>Actual return</dt><dd>{pct(project.actualReturnPct)}</dd></div>
      <div><dt>5-year ROI</dt><dd>{pct(project.roiPct)}</dd></div>
      <div><dt>Annual net cash</dt><dd>{money(project.annualNetCashFlow)} Cr</dd></div>
      <div><dt>Remaining capex</dt><dd>{money(project.remainingCapex)} Cr</dd></div>
      <div><dt>Strategic importance</dt><dd>{project.strategicImportance}/10</dd></div>
    </dl>
  );
}

export default function CapitalPanel({ projects }: { projects: ProjectDTO[] }) {
  const sandbox = useSandbox();
  return <Portfolio key={sandbox.resetVersion} projects={sandbox.isDemo ? sandbox.workspace.projects : projects} />;
}

function Portfolio({ projects }: { projects: ProjectDTO[] }) {
  const { isDemo, computed, setProjectDecision } = useSandbox();
  const [wacc, setWacc] = useState(defaultWacc);
  const [filter, setFilter] = useState("All");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [choices, choose] = useOptimistic(projects, (rows, change: { id: string; decision: Decision }) =>
    rows.map((row) => row.id === change.id ? { ...row, decision: change.decision } : row)
  );
  const portfolio = useMemo(() => isDemo && wacc === defaultWacc
    ? computed.portfolio : evaluatePortfolio(choices, wacc), [isDemo, computed.portfolio, choices, wacc]);
  const visible = portfolio.projects.filter((row) =>
    filter === "All" || row.performing === (filter === "Performing")
  );
  const hasProxies = visible.some((row) => row.roicBasis === "preTaxCashProxy");

  function save(project: ProjectEvaluation, decision: Decision) {
    if (pending || project.decision === decision) return;
    setError("");
    setMessage("");
    if (isDemo) {
      setProjectDecision(project.id, decision);
      setMessage("Saved " + decision + " for " + project.name + " in this browser.");
      return;
    }
    startTransition(async () => {
      choose({ id: project.id, decision });
      try {
        const result = await updateProjectDecision(project.id, decision, project.decision);
        if (result.ok) setMessage("Saved " + decision + " for " + project.name + ".");
        else setError(result.error);
      } catch {
        setError("Could not save the decision. Check your connection and try again.");
      }
    });
  }

  return (
    <>
      <div className="kpi-grid">
        <Kpi label="Total capital invested" value={money(portfolio.totalInvested)} detail="Capital deployed to date" />
        <Kpi label="Performing" value={portfolio.performingCount} tone="good" detail="At or above target return" />
        <Kpi label="Underperforming" value={portfolio.underperformingCount} tone="watch" detail="Below target return" />
        <Kpi label="Freed cash from exits" value={money(portfolio.freedCashFromExits)}
          tone={portfolio.freedCashFromExits ? "good" : undefined}
          detail={<Link href="/debt" className={styles.link}>Open Debt Lab <ArrowUpRight size={13} /></Link>} />
      </div>

      <Tabs.Root value={filter} onValueChange={setFilter} className={styles.portfolio}>
        <section className={"panel " + styles.controls} aria-label="Portfolio controls">
          <div className={styles.sensitivity}>
            <ControlSlider label="WACC sensitivity" value={wacc} min={0} max={30} step={0.25}
              unit="%" onChange={setWacc} />
            <button type="button" className="btn" disabled={wacc === defaultWacc}
              onClick={() => setWacc(defaultWacc)} aria-label="Reset WACC to 12%">
              <RotateCcw size={13} /> Reset
            </button>
          </div>
          <Tabs.List aria-label="Filter by project performance" className={"tabs " + styles.filters}>
            {filters.map((label) => <Tabs.Trigger key={label} value={label}>{label}</Tabs.Trigger>)}
          </Tabs.List>
        </section>

        <Tabs.Content key={filter} value={filter} className="panel">
          <SectionTitle title="Project performance" count={visible.length}>
            <span className="eyebrow muted">5-year horizon · ₹ Cr</span>
          </SectionTitle>
          {isDemo && wacc !== defaultWacc && <p className={styles.notice}>
            Sensitivity preview · The mission and dossier use the baseline WACC of <span className="mono">12%</span>.
          </p>}
          {error && <div role="alert" className={"bad " + styles.notice}>{error}</div>}
          <div className="table-scroll">
            <table className={"ledger " + styles.ledger} aria-busy={pending}>
              <caption className="sr-only">Project performance, recommendations and selected decisions</caption>
              <thead>
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col">Invested</th>
                  <th scope="col">NPV</th>
                  <th scope="col">IRR</th>
                  <th scope="col">ROIC</th>
                  <th scope="col">Risk</th>
                  <th scope="col" className="left">Verdict</th>
                  <th scope="col" className="left">Decision</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <Fragment key={row.id}>
                    <tr>
                      <td>
                        <button type="button" className={styles.project} aria-expanded={expanded === row.id}
                          aria-controls={"detail-" + row.id}
                          onClick={() => setExpanded(expanded === row.id ? null : row.id)}>
                          <ChevronDown size={14} aria-hidden />
                          <span>
                            {row.name}
                            <span className="muted">Exit value <span className="mono">{money(row.liquidationValue)} Cr</span></span>
                          </span>
                        </button>
                      </td>
                      <td>{num(row.totalInvested)}</td>
                      <td className={row.npv < 0 ? "bad" : undefined}>{num(row.npv)}</td>
                      <td title={row.irrPct === null ? "No valid rate of return for these cash flows" : undefined}>
                        {pct(row.irrPct)}
                      </td>
                      <td>{pct(row.roicPct)}{row.roicBasis === "preTaxCashProxy" ? "*" : ""}</td>
                      <td>{row.riskScore}<span className="muted">/10</span></td>
                      <td className="left">
                        <span className={styles.verdict + " " + verdictTone[row.verdict]}>{row.verdict}</span>
                      </td>
                      <td className="left">
                        <div role="group" aria-label={row.name + " decision"} className={styles.decision}>
                          {options.map((option) => (
                            <button key={option} type="button" disabled={pending}
                              aria-pressed={row.decision === option} onClick={() => save(row, option)}>
                              {option}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                    <tr id={"detail-" + row.id} hidden={expanded !== row.id}>
                      <td colSpan={8}><ProjectDetail project={row} /></td>
                    </tr>
                  </Fragment>
                ))}
                {!visible.length && (
                  <tr><td colSpan={8} className="muted">
                    {projects.length ? "No projects match this filter." : "No verified projects are available."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className={"muted " + styles.footnote}>
            <span>{hasProxies && "* ROIC uses pre-tax cash flow on deployed capital."}</span>
            <span role="status" aria-live="polite">
              {pending ? "Saving decision…" : message || "Only selected exits release cash to the Debt Lab."}
            </span>
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </>
  );
}
