"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, Check, ChevronDown, RotateCcw, Save, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { saveDebtScenario } from "@/app/actions/debt";
import { CashConflict } from "@/components/pilot/CashConflict";
import { CovenantEditor } from "@/components/pilot/CovenantEditor";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { changesTerms, type DebtScenarioInput } from "@/engine/debt";
import { datedLoans, simulateAvailableDebt, unassessedCovenants } from "@/engine/partial";
import { cashShortfall, compareRestructuring } from "@/engine/restructuring";
import type { MoneyDTO } from "@/engine/utils";
import { covenantMultiple, money, multiple } from "@/lib/format";
import { describeTerms, type LenderTerms as Terms } from "@/lib/planning";
import { workspaceTurnaround, type PlanData } from "@/lib/turnaround";
import { refinanceSandbox, sandboxTurnaround } from "@/sandbox/compute";
import { covenantsNotAssessed, itemHref } from "@/lib/readiness";
import { Comparison } from "./Comparison";
import { DebtLedger } from "./DebtLedger";
import { LenderTerms } from "./LenderTerms";
import { Instrument } from "@/components/three/Instrument";
import styles from "./debt.module.css";

type LabProps = {
  data: PlanData;
  // Every open facility has a remaining term, measured from a verified close.
  ready: boolean;
  // Terms carried from a Co-Pilot answer. They fill the controls and save nothing.
  proposed: Controls | null;
};

type Controls = {
  rateReductionBps: number; tenureExtensionMonths: number; applyFreedCash: boolean; loanId?: string | null;
  facilities?: Record<string, Terms>;
};
const baseline: Controls = { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: false, loanId: null, facilities: {} };
type Impact = ReturnType<typeof simulateAvailableDebt>;

function SaveScenario({ companyId, assumptions, impact, facility, lenders, onSaved }: {
  companyId: string;
  facility: string;
  /** Each lender with its own terms, in words. */
  lenders: [string, string][];
  assumptions: Controls & { principalPaydownFromCash: MoneyDTO };
  impact: Impact;
  onSaved: (name: string) => void;
}) {
  const { isDemo, saveSandboxScenario } = useSandbox();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || pending) return;
    setPending(true);
    setError("");
    try {
      const result = isDemo
        ? { ok: saveSandboxScenario(name), error: "Use a name of up to 80 characters. Each preset holds up to 100 scenarios." }
        : await saveDebtScenario(companyId, name.trim(), assumptions, impact);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onSaved(name.trim());
      setOpen(false);
      setName("");
    } catch {
      setError("Could not save this scenario. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(value) => {
      if (pending) return;
      setOpen(value);
      setError("");
    }}>
      <Dialog.Trigger className="btn primary"><Save size={14} /> Save Scenario</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.dialog}>
          <Dialog.Title>Save scenario</Dialog.Title>
          <Dialog.Description className={styles.description}>
            {isDemo ? "Save these debt terms in this browser. Restoring them uses the project exits you have selected at that time."
              : "Save these assumptions and their projected impact alongside your verified baseline."}
          </Dialog.Description>
          <form onSubmit={save}>
            <label htmlFor="scenario-name">Scenario name</label>
            <input id="scenario-name" value={name} onChange={(e) => setName(e.target.value)}
              maxLength={80} placeholder="Lender negotiation" required disabled={pending} />
            <dl>
              <div><dt>Applies to</dt><dd>{facility}</dd></div>
              <div><dt>Rate cut</dt><dd>{assumptions.rateReductionBps} bps</dd></div>
              <div><dt>Tenure extension</dt><dd>{assumptions.tenureExtensionMonths} months</dd></div>
              {lenders.map(([name, terms]) => <div key={name}><dt>{name}</dt><dd>{terms}</dd></div>)}
              <div><dt>Principal repaid</dt><dd>{money(impact.appliedPaydown)} Cr</dd></div>
            </dl>
            {error && <p role="alert" className="bad">{error}</p>}
            <div className={styles.actions}>
              <Dialog.Close className="btn" type="button" disabled={pending}>Cancel</Dialog.Close>
              <button className="btn primary" disabled={pending || !name.trim()} type="submit">
                {pending ? "Saving…" : "Save Scenario"}
              </button>
            </div>
          </form>
          <Dialog.Close className={styles.close} aria-label="Close dialog" disabled={pending}><X size={18} /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DebtLab(props: LabProps) {
  const { isDemo, overlay, computed, updateDebtControls, resetVersion } = useSandbox();
  const { base, workspace } = computed;
  const { data } = props;
  const { loans, statement, covenants, closingCash } = isDemo ? base : data;
  const companyId = data.company.id;
  const ready = isDemo || props.ready;
  const undated = loans.every(loan => loan.remainingMonths === null);
  const gap = isDemo ? null : data.debtPosition;
  const freedCashFromExits = isDemo ? computed.portfolio.freedCashFromExits : data.portfolio.freedCashFromExits;
  const scenarios = isDemo ? overlay.savedScenarios.map(row => ({ ...row, assumptionsJson: row.controls })) : data.scenarios;
  const [local, setLocal] = useState(props.proposed ?? baseline);
  const controls = isDemo ? overlay.debtControls : ready ? local : baseline;
  const setControls = isDemo ? updateDebtControls : setLocal;
  const [status, setStatus] = useState({
    version: resetVersion, message: props.proposed ? "Terms from Co-Pilot are set below. Nothing is saved until you save a scenario." : "",
  });
  const notice = status.version === resetVersion ? status.message : "";
  const setNotice = (message: string) => setStatus({ version: resetVersion, message });
  const hasExits = freedCashFromExits !== 0;
  const facility = loans.find(loan => loan.id === controls.loanId)?.lenderName ?? "All facilities";
  const assumptions = useMemo(() => ({
    ...controls,
    applyFreedCash: hasExits && controls.applyFreedCash,
    principalPaydownFromCash: controls.applyFreedCash ? freedCashFromExits : 0,
  }), [controls, freedCashFromExits, hasExits]);
  const impact = useMemo(() => isDemo ? computed.debt : simulateAvailableDebt(loans, covenants, statement, assumptions),
    [isDemo, computed.debt, loans, covenants, statement, assumptions]);
  const simulate = useCallback((terms: DebtScenarioInput) => isDemo ? refinanceSandbox({ workspace, base }, terms).debt
    : simulateAvailableDebt(loans, covenants, statement, terms), [isDemo, workspace, base, loans, covenants, statement]);
  const outcomes = useMemo(() => {
    const dated = datedLoans(loans);
    return dated?.length ? compareRestructuring(dated, assumptions, simulate) : null;
  }, [loans, assumptions, simulate]);
  // Untouched controls leave the plan with the scenario chosen in 02 SURVIVAL.
  const { allocation } = useMemo(() => isDemo ? sandboxTurnaround(computed)
    : workspaceTurnaround(data, changesTerms(assumptions) ? { terms: assumptions } : {}), [isDemo, computed, data, assumptions]);
  const facilities = controls.facilities ?? {};
  const relief = impact.afterRelief;
  const fromCash = Number(impact.cashFromBalance) > 0;
  const shortfall = cashShortfall(impact.cashFromBalance, closingCash);
  const { before, after } = impact;
  // A term without its inputs is pending. Neither state reads as zero breaches.
  const pending = unassessedCovenants(covenants, statement);
  const assessed = impact.covenants.length > 0;
  const dscr = impact.covenants.find(term => term.metric === "DSCR");
  const beforeLabel = covenantMultiple(before.dscr, dscr?.threshold, dscr?.beforeStatus === "breach" ? dscr.operator : undefined);
  const afterLabel = covenantMultiple(after.dscr, dscr?.threshold, dscr?.afterStatus === "breach" ? dscr.operator : undefined);

  function change(next: Partial<Controls>) {
    setControls({ ...controls, ...next });
    setNotice("");
  }

  function restore(id: string) {
    const record = scenarios.find((row) => row.id === id);
    if (!record) return;
    const { rateReductionBps, tenureExtensionMonths, applyFreedCash, loanId = null, facilities = {} } = record.assumptionsJson;
    // Never widen one lender's terms to the whole loan book.
    if ([loanId ?? [], Object.keys(facilities)].flat().some(id => !loans.some(loan => loan.id === id))) {
      setNotice(`“${record.name}” changed one facility that is no longer in the loan ledger. Its terms were not applied.`);
      return;
    }
    // Always recompute with the current portfolio. Never reuse a saved cash amount.
    setControls({ rateReductionBps, tenureExtensionMonths, applyFreedCash: applyFreedCash && hasExits, loanId, facilities });
    setNotice(applyFreedCash && !hasExits
      ? `Restored “${record.name}” without paydown. No project exits are currently selected.`
      : `Restored “${record.name}” using the current ${isDemo ? "demo portfolio" : "verified profile"}.`);
  }

  return (
    <>
      <CashConflict allocation={allocation} current="/debt" />
      <div className="kpi-grid" aria-live="polite" aria-label="Simulated results compared to baseline">
        <Kpi label="Total debt" value={money(after.totalDebt)}
          detail={<>Before <span className="mono">{money(before.totalDebt)} Cr</span></>} />
        <Kpi label="Monthly debt service" value={money(after.monthlyDebtService)}
          detail={<>Before <span className="mono">{money(before.monthlyDebtService)} Cr</span></>} />
        <Kpi label="DSCR" value={afterLabel}
          detail={<>Before <span className="mono">{beforeLabel}</span></>} />
        {assessed ? <Kpi label="Breached covenants" value={after.breachedCovenants}
          tone={after.breachedCovenants ? "bad" : pending.length ? undefined : "good"}
          detail={<>Before <span className="mono">{before.breachedCovenants}</span>{pending.length > 0 && " · " + pending.length + " not assessed"}</>} />
          : <Kpi label="Breached covenants" value="—" detail={covenantsNotAssessed} />}
      </div>
      {gap && (gap.status === "required" || gap.status === "explained") && <p className={styles.gap} role="note">
        <span className="dot watch" />
        <span>The balance sheet reports <b className="mono">{money(gap.balanceSheetDebt)} Cr</b>. These figures use the loan ledger total of <b className="mono">{money(gap.loanLedgerDebt)} Cr</b>.</span>
        <Link href="/data#reconciliation">{gap.status === "required" ? "Reconcile in 00 DATA" : "View explanation in 00 DATA"} <ArrowUpRight size={13} aria-hidden /></Link>
      </p>}

      <section className="panel">
        <SectionTitle title="Restructuring simulator">
          {ready && <div className={styles.actions}>
            {scenarios.length > 0 && (
              <label className={`btn ${styles.saved}`}>
                Saved scenarios <ChevronDown size={14} />
                <select aria-label="Load saved scenario" value="" onChange={(e) => restore(e.target.value)}>
                  <option value="" disabled>Load saved scenario</option>
                  {scenarios.map((record) => <option key={record.id} value={record.id}>{record.name}</option>)}
                </select>
              </label>
            )}
            <button className="btn" onClick={() => change(baseline)}><RotateCcw size={14} /> Reset</button>
            <SaveScenario key={resetVersion} companyId={companyId} assumptions={assumptions} impact={impact} facility={facility}
              lenders={loans.flatMap(loan => facilities[loan.id] ? [[loan.lenderName, describeTerms(facilities[loan.id]!)]] : [])}
              onSaved={(name) => setNotice(`Saved “${name}”.` + (isDemo ? "" : " Select it in 02 SURVIVAL to add it to the combined turnaround plan."))} />
          </div>}
        </SectionTitle>
        {!ready ? <div className={styles.locked}>
          <p>{undated
            ? "Rate cuts and longer terms are measured from the reporting close. Confirm a statement to set that date."
            : "Some loans matured on or before the reporting close with a balance outstanding. Update the ledger to test new terms."}</p>
          <Link className="btn" href={itemHref(undated ? "balanceSheet" : "loanLedger")}>
            Upload in 00 DATA <ArrowUpRight size={14} aria-hidden /></Link>
        </div> : <div className={styles.simulator}>
          <div className={styles.assumptions}>
            {loans.length > 1 && <label className={styles.facility}>
              <span>Apply terms to</span>
              <span>
                <select value={controls.loanId ?? ""} onChange={e => change({ loanId: e.target.value || null })}>
                  <option value="">All facilities</option>
                  {loans.map(loan => <option key={loan.id} value={loan.id}>{loan.lenderName}</option>)}
                </select>
                <ChevronDown size={14} aria-hidden />
              </span>
            </label>}
            <div>
              <ControlSlider label="Rate cut" min={0} max={600} step={25} unit=" bps"
                value={controls.rateReductionBps} onChange={(rateReductionBps) => change({ rateReductionBps })} />
            </div>
            <div>
              <ControlSlider label="Tenure extension" min={0} max={60} step={1} unit=" months"
                value={controls.tenureExtensionMonths} onChange={(tenureExtensionMonths) => change({ tenureExtensionMonths })} />
            </div>
            <div className={styles.exits}>
              <div>
                <span>Apply freed cash</span>
                <button type="button" role="switch" aria-label="Apply freed cash from project exits"
                  aria-checked={assumptions.applyFreedCash} disabled={!hasExits}
                  className={styles.toggle} onClick={() => change({ applyFreedCash: !controls.applyFreedCash })}>
                  <span />
                </button>
              </div>
              <div>
                <Link href="/capital"><span className="mono">03</span> Project exits <ArrowUpRight size={13} /></Link>
                <span className={hasExits ? "mono good" : "mono"}>{money(freedCashFromExits)} Cr</span>
              </div>
              <p className="muted">
                {hasExits ? "Highest-rate loans are repaid first." : "Select Exit in Capital to free cash."}
              </p>
            </div>
          </div>
          <Instrument kind="debt" data={{
            beforeTotalDebt: before.totalDebt, afterTotalDebt: after.totalDebt,
            beforeDscr: before.dscr, afterDscr: after.dscr, beforeLabel, afterLabel, covenants: impact.covenants,
            loans: impact.allocations, level: isDemo && computed.isSolved,
          }} />
        </div>}
        {isDemo && computed.refinancedPrincipal > 0 && <div className={styles.notice}>
          <p>Demo assumption · Extending the term by at least <span className="mono">12</span> months moves <span className="mono">{money(computed.refinancedPrincipal)} Cr</span> of scheduled principal beyond the current year. This changes current liabilities without adding cash.</p>
        </div>}
        {relief && <div className={styles.notice} data-notice="relief">
          <span className="dot watch" /><p>Relief ends after month <b className="mono">{relief.months}</b>. The figures above average the next 12 months.
            Debt service then becomes <b className="mono">{money(relief.monthlyDebtService)} Cr</b> a month
            {relief.dscr !== null && <> and DSCR <b className="mono">{multiple(relief.dscr)}</b></>}.
            {relief.breachedDscrCovenants > 0 && " " + (relief.breachedDscrCovenants === 1 ? "One DSCR covenant" : relief.breachedDscrCovenants + " DSCR covenants")
              + " would be in breach from that point."}</p>
        </div>}
        {after.dscr === null && Number(after.totalDebt) > 0 && Number(after.monthlyDebtService) === 0 && <div className={styles.notice}>
          <span className="dot watch" /><p>No payment falls due in the next 12 months, so DSCR cannot be calculated. A DSCR covenant counts as breached until it can be tested.</p>
        </div>}
        {fromCash && <div className={styles.notice} data-notice="funding">
          <span className={"dot " + (Number(shortfall) > 0 ? "bad" : "watch")} />
          <p>Prepayments and fees take <b className="mono">{money(impact.cashFromBalance)} Cr</b> from company cash, after any exit proceeds.{" "}
            {shortfall === null ? "Closing cash is not verified, so check that this is available."
              : Number(shortfall) > 0 ? <>That is <b className="mono">{money(shortfall)} Cr</b> more than closing cash.</>
                : <>Closing cash is <b className="mono">{money(closingCash)} Cr</b>.</>}</p>
        </div>}
        {notice && <div className={styles.notice} role="status"><Check size={15} />{notice}</div>}
      </section>
      {ready && loans.length > 0 && <LenderTerms loans={loans} allocations={impact.allocations} facilities={facilities}
        common={id => !controls.loanId || controls.loanId === id
          ? { rateReductionBps: controls.rateReductionBps, tenureExtensionMonths: controls.tenureExtensionMonths } : {}}
        onChange={next => change({ facilities: next })} />}
      {ready && outcomes && <Comparison outcomes={outcomes} assessed={assessed} />}
      <DebtLedger loans={loans} impact={impact} pending={pending} editor={!isDemo && loans.length > 0
        ? <CovenantEditor companyId={companyId} loans={loans} covenants={data.covenants} /> : null} />
    </>
  );
}
