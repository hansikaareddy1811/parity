"use client";

import { useSandbox } from "@/sandbox/SandboxProvider";
import { useState } from "react";
import dynamic from "next/dynamic";
import { RotateCcw } from "lucide-react";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { simulateSurvival, type SurvivalProfileDTO } from "@/engine/survival";
import { money, num } from "@/lib/format";
import styles from "./survival.module.css";

const CashCurve = dynamic(() => import("./CashCurve"), {
  ssr: false,
  loading: () => <div className="eyebrow muted">Loading cash curve…</div>,
});

const baseline = {
  revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0,
};

const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit", month: "short", timeZone: "UTC",
});

function weekLabel(week: number | null) {
  return week === null ? "13+ wks" : "Week " + String(week).padStart(2, "0");
}

export default function SurvivalPanel(props: { profile: SurvivalProfileDTO }) {
  const { isDemo, overlay, computed, updateSurvivalControls } = useSandbox();
  const [local, setLocal] = useState(baseline);
  const profile = isDemo ? computed.base.survival : props.profile;
  const stress = isDemo ? overlay.survivalControls : local;
  const setStress = isDemo ? updateSurvivalControls : setLocal;
  const result = isDemo ? computed.survival : simulateSurvival(profile, stress);
  const { dayZeroWeek, adjustedDayZeroWeek, unlockBreakdown, workingCapitalUnlocked } = result;
  const changed = Object.values(stress).some(Boolean);
  function adjust(name: keyof typeof baseline) {
    return (value: number) => setStress({ ...stress, [name]: value });
  }

  return (
    <>
      <div className="kpi-grid" aria-live="polite" aria-atomic="true">
        <Kpi label="Starting cash" value={money(String(profile.startingCash))} detail="Opening balance" />
        <Kpi label="Day Zero" value={weekLabel(dayZeroWeek)}
          tone={dayZeroWeek === null ? "good" : "bad"}
          detail={dayZeroWeek === null ? "Baseline stays solvent" : "First baseline shortfall"} />
        <Kpi label="Cash unlocked" value={money(workingCapitalUnlocked)}
          tone={workingCapitalUnlocked ? "good" : undefined} detail="One-time release in W01" />
        <Kpi label="Adjusted runway" value={weekLabel(adjustedDayZeroWeek)}
          tone={adjustedDayZeroWeek === null ? "good" : "bad"}
          detail={adjustedDayZeroWeek === null ? "No shortfall in 13 weeks" : "First projected shortfall"} />
      </div>

      <section className={"panel " + styles.simulator} aria-label="13-week cash simulation">
        <div className={styles.figure}>
          <SectionTitle title="13-week cash curve">
            <div className={styles.legend}>
              <span className={changed ? styles.dashed : undefined}>Baseline</span>
              {changed && <span>Adjusted</span>}
            </div>
          </SectionTitle>
          <div className={styles.plot}>
            <CashCurve result={result} changed={changed} />
          </div>
          <div className={styles.caption}>
            <span className="muted">Week 13 close</span>
            <span className="mono">{money(result.adjustedEndingCash)} Cr</span>
            {result.deferredInflow !== 0 && (
              <span className="muted">Deferred beyond W13 <span className="mono">{money(result.deferredInflow)} Cr</span></span>
            )}
          </div>
        </div>
        <div className={styles.controls}>
          <SectionTitle title="Liquidity controls">
            <button type="button" className="btn" disabled={!changed} onClick={() => setStress(baseline)}>
              <RotateCcw size={13} /> Reset
            </button>
          </SectionTitle>
          <div className={styles.sliders}>
            <ControlSlider label="Revenue drop" value={stress.revenueDropPct} min={0} max={100}
              unit="%" onChange={adjust("revenueDropPct")} />
            <ControlSlider label="AR delay" value={stress.arDelayDays} min={0} max={91}
              unit=" days" onChange={adjust("arDelayDays")} />
            <div className={"eyebrow muted " + styles.subhead}>Working capital</div>
            <ControlSlider label="AR tightening" value={stress.arTightenDays} min={0} max={profile.receivablesDays}
              unit=" days" onChange={adjust("arTightenDays")} />
            <ControlSlider label="Inventory cut" value={stress.inventoryCutDays} min={0} max={profile.inventoryDays}
              unit=" days" onChange={adjust("inventoryCutDays")} />
            <ControlSlider label="AP stretch" value={stress.apStretchDays} min={0} max={90}
              unit=" days" onChange={adjust("apStretchDays")} />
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

      <section className="panel">
        <SectionTitle title="Weekly cash ledger">
          <span className="eyebrow muted">{changed ? "Adjusted flows" : "Baseline"} · ₹ Cr</span>
        </SectionTitle>
        <div className="table-scroll">
          <table className={"ledger " + styles.ledger}>
            <caption className="sr-only">Weekly cash flows and closing balances in INR crores</caption>
            <thead>
              <tr>
                <th scope="col">Week</th>
                <th scope="col">Inflow</th>
                <th scope="col">Outflow</th>
                <th scope="col">Debt service</th>
                <th scope="col">Net cash flow</th>
                <th scope="col">Base close</th>
                <th scope="col">Adjusted close</th>
              </tr>
            </thead>
            <tbody>
              {result.adjustedWeeks.map((row, index) => (
                <tr key={row.week} data-shortfall={row.week === adjustedDayZeroWeek}>
                  <td>
                    <span className="mono">W{String(row.week).padStart(2, "0")}</span>
                    <span className={"muted " + styles.date}>
                      {shortDate.format(new Date(profile.weeklyScheduleJson[index]!.weekStart))}
                    </span>
                    {row.week === adjustedDayZeroWeek && <span className="bad eyebrow">Day Zero</span>}
                  </td>
                  <td>{num(row.inflow)}</td>
                  <td>{num(row.outflow)}</td>
                  <td>{num(row.debtService)}</td>
                  <td>{num(row.netCashFlow)}</td>
                  <td className="muted">{num(result.weeks[index]!.endingCash)}</td>
                  <td className={row.endingCash < 0 ? "bad" : undefined}>{num(row.endingCash)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
