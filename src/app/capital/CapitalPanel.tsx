"use client";

import { Fragment, useEffect, useMemo, useOptimistic, useState, useTransition } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { saveCapitalPlan, updateProjectDecision } from "@/app/actions/capital";
import { CashConflict } from "@/components/pilot/CashConflict";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { useDraft } from "@/components/pilot/useDraft";
import type { AllocationLimits, ProjectRecommendation } from "@/engine/allocation";
import { evaluatePortfolio, type ProjectDTO, type ProjectEvaluation } from "@/engine/capital";
import { actionTone, projectReason, projectReasons, years } from "@/lib/capital-copy";
import { money, num, pct } from "@/lib/format";
import { defaultWacc, emptyPlan, type CapitalPlan } from "@/lib/planning";
import { workspaceTurnaround, type PlanData } from "@/lib/turnaround";
import { sandboxTurnaround } from "@/sandbox/compute";
import { sampleProposals } from "@/sandbox/proposals";
import { Allocation } from "./Allocation";
import { Limits } from "./Limits";
import styles from "./capital.module.css";

type Decision = ProjectDTO["decision"];
const options = ["continue", "review", "exit"] as const;
const filters = ["All", "Performing", "Underperforming"];
const beyondLedger = "Beyond 5 years";
type Exit = CapitalPlan["exits"][string];
const noExit: Exit = { costPct: 0, months: 0 };

function ProjectDetail({ project, review, limits, exit, onExit }: {
  project: ProjectEvaluation; review: ProjectRecommendation; limits: AllocationLimits; exit: Exit; onExit: (terms: Exit) => void;
}) {
  return (<div className={styles.detail}>
    <ul className={styles.reasons}>{projectReasons(review, project, limits).map(reason => <li key={reason}>{reason}</li>)}</ul>
    <dl className={styles.details}>
      <div><dt>5-year verdict</dt><dd className="capitalize">{project.verdict}</dd></div>
      <div><dt>Payback</dt><dd>{years(review.paybackYears, beyondLedger)}</dd></div>
      <div><dt>Discounted payback</dt><dd>{years(review.discountedPaybackYears, beyondLedger)}</dd></div>
      <div><dt>Target return</dt><dd>{pct(project.expectedReturnPct)}</dd></div>
      <div><dt>Actual return</dt><dd>{pct(project.actualReturnPct)}</dd></div>
      <div><dt>5-year ROI</dt><dd>{pct(project.roiPct)}</dd></div>
      <div><dt>Annual net cash</dt><dd>{money(project.annualNetCashFlow)} Cr</dd></div>
      <div><dt>Remaining capex</dt><dd>{money(project.remainingCapex)} Cr</dd></div>
      <div><dt>Strategic importance</dt><dd>{project.strategicImportance}/10</dd></div>
      <div><dt>Net sale proceeds</dt><dd>{money(review.netProceeds)} Cr</dd></div>
    </dl>
    <div className={styles.exitTerms}>
      <ControlSlider label="Exit cost" min={0} max={100} unit="%" value={exit.costPct}
        onChange={costPct => onExit({ ...exit, costPct })} />
      <ControlSlider label="Time to sell" min={0} max={60} unit=" months" value={exit.months}
        onChange={months => onExit({ ...exit, months })} />
      <p className="muted">Exit cost is a share of the sale value. Both assumptions change this recommendation only. The dossier and Co-Pilot use the 5-year verdict.</p>
    </div>
  </div>);
}

/** The visitor's browser holds a demo plan. A private plan stays a draft until it is saved. */
function usePlan(data: PlanData) {
  const { isDemo, overlay, updateCapitalPlan } = useSandbox();
  const { plan: draft, change, save, status } = useDraft(data.capitalPlan, (revision, plan) => saveCapitalPlan(data.company.id, revision, plan));
  const plan = isDemo ? overlay.capitalPlan ?? emptyPlan : draft;
  return { plan, change: isDemo ? (next: Partial<CapitalPlan>) => updateCapitalPlan({ ...plan, ...next }) : change, save, status };
}

type PanelProps = { data: PlanData; focus: string | null };

/** A linked project opens expanded. The decision stays with the reader. */
export default function CapitalPanel(props: PanelProps) {
  return <Portfolio key={useSandbox().resetVersion} {...props} />;
}

function Portfolio({ data, focus }: PanelProps) {
  const { isDemo, computed, workspace, setProjectDecision } = useSandbox();
  const projects = isDemo ? workspace.projects : data.projects;
  const { plan, change, save: savePlan, status } = usePlan(data);
  const wacc = plan.waccPct;
  const [filter, setFilter] = useState("All");
  const [expanded, setExpanded] = useState(focus);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [choices, choose] = useOptimistic(projects, (rows, change: { id: string; decision: Decision }) =>
    rows.map((row) => row.id === change.id ? { ...row, decision: change.decision } : row)
  );
  const portfolio = useMemo(() => isDemo && wacc === defaultWacc
    ? computed.portfolio : evaluatePortfolio(choices, wacc), [isDemo, computed.portfolio, choices, wacc]);
  // Debt Lab draws on the shared cash first, so no recommendation here spends the same money again.
  const view = useMemo(() => {
    const live = { projects: choices, portfolio, capital: plan };
    return isDemo ? sandboxTurnaround(computed, live) : workspaceTurnaround(data, live);
  }, [isDemo, computed, data, choices, portfolio, plan]);
  const { limits, position, claims: { review, allocation } } = view;
  const recommended = new Map(review.recommendations.map(row => [row.projectId, row]));
  useEffect(() => {
    if (focus) document.getElementById("detail-" + focus)?.previousElementSibling?.scrollIntoView({ block: "center" });
  }, [focus]);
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
      <CashConflict allocation={view.allocation} current="/capital" />
      {projects.length > 0 && <div className="kpi-grid">
        <Kpi label="Total capital invested" value={money(portfolio.totalInvested)} detail="Capital deployed to date" />
        <Kpi label="Performing" value={portfolio.performingCount} tone="good" detail="At or above target return" />
        <Kpi label="Underperforming" value={portfolio.underperformingCount} tone="watch" detail="Below target return" />
        <Kpi label="Freed cash from exits" value={money(portfolio.freedCashFromExits)}
          tone={portfolio.freedCashFromExits ? "good" : undefined}
          detail={<Link href="/debt" className={styles.link}>Open Debt Lab <ArrowUpRight size={13} /></Link>} />
      </div>}
      <Limits plan={plan} allocation={allocation} position={position} planned={Number(view.impact.cashFromBalance) > 0} demo={isDemo} status={status} onChange={change} onSave={savePlan} />

      {projects.length > 0 && <Tabs.Root value={filter} onValueChange={setFilter} className="panel">
        <SectionTitle title="Project performance" count={visible.length}>
          <div className={styles.saving}>
            <span className="eyebrow muted">5-year horizon · ₹ Cr</span>
            <Tabs.List aria-label="Filter by project performance" className={"tabs " + styles.filters}>
              {filters.map((label) => <Tabs.Trigger key={label} value={label}>{label}</Tabs.Trigger>)}
            </Tabs.List>
          </div>
        </SectionTitle>
        <Tabs.Content key={filter} value={filter}>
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
                  <th scope="col" className="left">Recommendation</th>
                  <th scope="col" className="left">Decision</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const advice = recommended.get(row.id)!;
                  return <Fragment key={row.id}>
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
                        <span className={styles.verdict + " " + actionTone[advice.action]}>{advice.action}</span>
                        <span className={styles.reason}>{projectReason(advice)}</span>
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
                      <td colSpan={8}><ProjectDetail project={row} review={advice} limits={limits} exit={plan.exits[row.id] ?? noExit}
                        onExit={terms => change({ exits: { ...plan.exits, [row.id]: terms } })} /></td>
                    </tr>
                  </Fragment>;
                })}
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
              {pending ? "Saving decision…" : message || "Only selected exits release cash to the Debt Lab, at the ledger's sale value before exit costs."}
            </span>
          </div>
        </Tabs.Content>
      </Tabs.Root>}
      <Allocation plan={plan} allocation={allocation} samples={isDemo ? sampleProposals : []} onChange={change} />
    </>
  );
}
