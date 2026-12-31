"use client";

import { useSandbox } from "@/sandbox/SandboxProvider";
import { useMemo } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { RotateCcw } from "lucide-react";
import { saveTurnaroundPlan } from "@/app/actions/survival";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { useDraft } from "@/components/pilot/useDraft";
import { changesTerms, type DebtScenarioInput } from "@/engine/debt";
import { debtServiceSchedule, operatingRunRate, rollForward } from "@/engine/forecast";
import { simulateSurvival } from "@/engine/survival";
import { money } from "@/lib/format";
import { forecastRecords, outlook, type OutlookBase } from "@/lib/outlook";
import { noStress, type ForecastPlan as Plan, type SurvivalControls } from "@/lib/planning";
import { itemHref } from "@/lib/readiness";
import { selectedTerms, type PlanData } from "@/lib/turnaround";
import { Actuals } from "./Actuals";
import { ForecastPlan, type DebtOption } from "./ForecastPlan";
import { WeeklyLedger } from "./WeeklyLedger";
import styles from "./survival.module.css";

const CashCurve = dynamic(() => import("./CashCurve"), {
  ssr: false,
  loading: () => <div className="eyebrow muted">Loading cash curve…</div>,
});

/** A private plan names a saved Debt Lab scenario. The demo follows the live Debt Lab controls. */
function useTerms(data: PlanData, scenarioId: string | null) {
  const { isDemo, computed } = useSandbox();
  const options = useMemo((): (DebtOption & { terms: DebtScenarioInput | null })[] => isDemo ? [] : data.scenarios.map(({ id, name }) => {
    const terms = selectedTerms(data, id)!.terms;
    return { id, name, terms, usable: terms !== null && changesTerms(terms) };
  }), [isDemo, data]);
  if (isDemo) {
    return { options, terms: computed.plannedTerms, usable: computed.plannedTerms !== null, latest: null,
      reason: computed.plannedTerms ? "Repayments follow the loan ledger. The terms in Debt Lab are ready to test." : "No new terms are set. Change a rate, term or prepayment first." };
  }
  const selected = options.find(row => row.id === scenarioId);
  const latest = options.find(row => row.usable) ?? null;
  return { options, terms: selected?.usable ? selected.terms : null, usable: Boolean(selected ? selected.usable : latest), latest,
    reason: selected && !selected.usable ? "“" + selected.name + "” no longer matches the loan ledger or changes nothing, so repayments follow the contract."
      : latest ? "Repayments follow the loan ledger. Select a saved scenario to test it here." : "Repayments follow the loan ledger. Save a scenario with new terms first." };
}

export default function SurvivalPanel({ data }: { data: PlanData }) {
  const { isDemo, overlay, computed, updateSurvivalControls, updateForecast, resetVersion } = useSandbox();
  const draft = useDraft(data.turnaround, (revision, plan) => saveTurnaroundPlan(data.company.id, revision, plan));
  const base: OutlookBase = isDemo ? computed.base : data;
  const plan: Plan = isDemo ? computed.forecastPlan : draft.plan;
  const stress = isDemo ? overlay.survivalControls : draft.plan.controls;
  const change: (next: Partial<Plan>) => void = isDemo ? updateForecast : draft.change;
  const setStress = (controls: SurvivalControls) => isDemo ? updateSurvivalControls(controls) : draft.change({ controls });

  const debt = useTerms(data, draft.plan.scenarioId);
  const basis = plan.debtBasis === "restructured" && debt.terms ? "restructured" : "contractual";
  const contractual = outlook(base, plan)!;
  const { forecast, profile } = basis === "restructured" ? outlook(base, plan, debt.terms)! : contractual;
  const result = simulateSurvival(profile, stress);
  const { horizon } = plan;
  const { dayZeroWeek, adjustedDayZeroWeek, unlockBreakdown, workingCapitalUnlocked } = result;
  const weekLabel = (week: number | null) => week === null ? horizon + "+ wks" : "Week " + String(week).padStart(2, "0");

  const records = forecastRecords(base);
  const parts = [
    operatingRunRate(records.statement) && "average weekly receipts and costs",
    debtServiceSchedule(records, [forecast.weeks[0]!.weekStart]) && "contractual repayments",
  ].filter(part => part !== null);

  const changed = Object.values(stress).some(Boolean);
  // Releasing working capital needs annual revenue and cost of goods sold.
  const lever = (days: number) => profile.workingCapital ? days : 0;
  function adjust(name: keyof SurvivalControls) {
    return (value: number) => setStress({ ...stress, [name]: value });
  }
  /** Date the plan when it is switched on. Its prepayments and fees are paid that week. */
  function setBasis(debtBasis: Plan["debtBasis"], scenarioId = draft.plan.scenarioId ?? debt.latest?.id ?? null) {
    const next = { debtBasis, planWeek: debtBasis === "restructured" ? plan.planWeek ?? forecast.weeks[0]!.weekStart : null };
    if (isDemo) updateForecast(next);
    else draft.change({ ...next, scenarioId });
  }

  return (
    <>
      <div className="kpi-grid" aria-live="polite" aria-atomic="true">
        <Kpi label="Starting cash" value={money(String(profile.startingCash))}
          detail={forecast.completed.length ? "After " + forecast.completed.length + (forecast.completed.length === 1 ? " completed week" : " completed weeks") : "Opening balance"} />
        <Kpi label="Day Zero" value={weekLabel(dayZeroWeek)}
          tone={dayZeroWeek === null ? "good" : "bad"}
          detail={dayZeroWeek === null ? "Baseline stays solvent" : "First baseline shortfall"} />
        <Kpi label="Cash unlocked" value={money(workingCapitalUnlocked)}
          tone={workingCapitalUnlocked ? "good" : undefined} detail="One-time release in W01" />
        <Kpi label="Adjusted runway" value={weekLabel(adjustedDayZeroWeek)}
          tone={adjustedDayZeroWeek === null ? "good" : "bad"}
          detail={adjustedDayZeroWeek === null ? "No shortfall in " + horizon + " weeks" : "First projected shortfall"} />
      </div>

      <ForecastPlan plan={plan} forecast={forecast} basis={basis} demo={isDemo} status={draft.status} onChange={change} onBasis={setBasis} onSave={draft.save}
        dayZero={{ contractual: simulateSurvival(contractual.profile, noStress).dayZeroWeek, restructured: dayZeroWeek }}
        prefill={{ available: parts.length > 0, parts: parts.join(" and ") }}
        debt={{ available: debt.usable, reason: debt.reason, options: debt.options, selected: draft.plan.scenarioId,
          onSelect: id => id === null ? setBasis("contractual", null) : draft.change({ scenarioId: id }) }} />

      <section className={"panel " + styles.simulator} aria-label={horizon + "-week cash simulation"}>
        <div className={styles.figure}>
          <SectionTitle title={horizon + "-week cash curve"}>
            <div className={styles.legend}>
              <span className={changed ? styles.dashed : undefined}>Baseline</span>
              {changed && <span>Adjusted</span>}
            </div>
          </SectionTitle>
          <div className={styles.plot}>
            <CashCurve result={result} changed={changed} />
          </div>
          <div className={styles.caption}>
            <span className="muted">Week {horizon} close</span>
            <span className="mono">{money(result.adjustedEndingCash)} Cr</span>
            {result.deferredInflow !== 0 && (
              <span className="muted">Deferred beyond W{horizon} <span className="mono">{money(result.deferredInflow)} Cr</span></span>
            )}
          </div>
        </div>
        <div className={styles.controls}>
          <SectionTitle title="Liquidity controls">
            <button type="button" className="btn" disabled={!changed} onClick={() => setStress(noStress)}>
              <RotateCcw size={13} /> Reset
            </button>
          </SectionTitle>
          <div className={styles.sliders}>
            <ControlSlider label="Revenue drop" value={stress.revenueDropPct} min={0} max={100}
              unit="%" onChange={adjust("revenueDropPct")} />
            <ControlSlider label="AR delay" value={stress.arDelayDays} min={0} max={91}
              unit=" days" onChange={adjust("arDelayDays")} />
            <div className={"eyebrow muted " + styles.subhead}>Working capital</div>
            <ControlSlider label="AR tightening" value={stress.arTightenDays} min={0} max={lever(profile.receivablesDays)}
              unit=" days" onChange={adjust("arTightenDays")} />
            <ControlSlider label="Inventory cut" value={stress.inventoryCutDays} min={0} max={lever(profile.inventoryDays)}
              unit=" days" onChange={adjust("inventoryCutDays")} />
            <ControlSlider label="AP stretch" value={stress.apStretchDays} min={0} max={lever(90)}
              unit=" days" onChange={adjust("apStretchDays")} />
            {!profile.workingCapital && <p className="muted text-xs py-3">Working capital levers need annual revenue and cost of goods sold. <Link className="underline" href={itemHref("incomeStatement")}>Upload the income statement in 00 DATA</Link>.</p>}
          </div>
        </div>
        {workingCapitalUnlocked !== 0 && (
          <div className={styles.unlock}>
            <span className="eyebrow muted">Cash released</span>
            <span>Receivables <b className="mono good">{money(unlockBreakdown.receivables)} Cr</b></span>
            <span>Inventory <b className="mono good">{money(unlockBreakdown.inventory)} Cr</b></span>
            <span>Payables <b className="mono good">{money(unlockBreakdown.payables)} Cr</b></span>
          </div>
        )}
      </section>

      <WeeklyLedger key={"ledger" + resetVersion} weeks={forecast.weeks} result={result} changed={changed} edits={plan.edits} onEdits={edits => change({ edits })} />
      <Actuals key={"actuals" + resetVersion} forecast={forecast} onRecord={actual => change({ actuals: rollForward(plan, forecast, actual).actuals })}
        onUndo={() => change({ actuals: plan.actuals.slice(0, -1) })} />
    </>
  );
}
