"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, Check, ChevronDown, RotateCcw, Save, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { saveDebtScenario } from "@/app/actions/debt";
import { ControlSlider, Kpi, SectionTitle } from "@/components/pilot/Panel";
import { simulateDebt } from "@/engine/debt";
import type { MoneyDTO } from "@/engine/utils";
import { covenantMultiple, money } from "@/lib/format";
import type { Workspace } from "@/lib/workspace";
import { DebtLedger } from "./DebtLedger";
import { Instrument } from "@/components/three/Instrument";
import styles from "./debt.module.css";

type LabProps = Pick<Workspace, "loans" | "covenants" | "statement" | "scenarios"> & {
  companyId: string;
  freedCashFromExits: MoneyDTO;
};

const baseline = { rateReductionBps: 0, tenureExtensionMonths: 0, applyFreedCash: false };
type Controls = typeof baseline;
type Impact = ReturnType<typeof simulateDebt>;

function SaveScenario({ companyId, assumptions, impact, onSaved }: {
  companyId: string;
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
              <div><dt>Rate cut</dt><dd>{assumptions.rateReductionBps} bps</dd></div>
              <div><dt>Tenure extension</dt><dd>{assumptions.tenureExtensionMonths} months</dd></div>
              <div><dt>Paydown from exits</dt><dd>{money(impact.appliedPaydown)} Cr</dd></div>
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
  const { loans, statement, covenants } = isDemo ? computed.base : props;
  const { companyId } = props;
  const freedCashFromExits = isDemo ? computed.portfolio.freedCashFromExits : props.freedCashFromExits;
  const scenarios = isDemo ? overlay.savedScenarios.map(row => ({ ...row, assumptionsJson: row.controls })) : props.scenarios;
  const [local, setLocal] = useState(baseline);
  const controls = isDemo ? overlay.debtControls : local;
  const setControls = isDemo ? updateDebtControls : setLocal;
  const [status, setStatus] = useState({ version: resetVersion, message: "" });
  const notice = status.version === resetVersion ? status.message : "";
  const setNotice = (message: string) => setStatus({ version: resetVersion, message });
  const hasExits = freedCashFromExits !== 0;
  const assumptions = useMemo(() => ({
    ...controls,
    applyFreedCash: hasExits && controls.applyFreedCash,
    principalPaydownFromCash: controls.applyFreedCash ? freedCashFromExits : 0,
  }), [controls, freedCashFromExits, hasExits]);
  const impact = useMemo(() => isDemo ? computed.debt : simulateDebt(loans, covenants, statement, assumptions),
    [isDemo, computed.debt, loans, covenants, statement, assumptions]);
  const { before, after } = impact;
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
    const { rateReductionBps, tenureExtensionMonths, applyFreedCash } = record.assumptionsJson;
    // Always recompute with the current portfolio. Never reuse a saved cash amount.
    setControls({ rateReductionBps, tenureExtensionMonths, applyFreedCash: applyFreedCash && hasExits });
    setNotice(applyFreedCash && !hasExits
      ? `Restored “${record.name}” without paydown. No project exits are currently selected.`
      : `Restored “${record.name}” using the current ${isDemo ? "demo portfolio" : "verified profile"}.`);
  }

  return (
    <>
      <div className="kpi-grid" aria-live="polite" aria-label="Simulated results compared to baseline">
        <Kpi label="Total debt" value={money(after.totalDebt)}
          detail={<>Before <span className="mono">{money(before.totalDebt)} Cr</span></>} />
        <Kpi label="Monthly debt service" value={money(after.monthlyDebtService)}
          detail={<>Before <span className="mono">{money(before.monthlyDebtService)} Cr</span></>} />
        <Kpi label="DSCR" value={afterLabel}
          detail={<>Before <span className="mono">{beforeLabel}</span></>} />
        <Kpi label="Breached covenants" value={after.breachedCovenants}
          tone={after.breachedCovenants ? "bad" : "good"}
          detail={<>Before <span className="mono">{before.breachedCovenants}</span></>} />
      </div>

      <section className="panel">
        <SectionTitle title="Restructuring simulator">
          <div className={styles.actions}>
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
            <SaveScenario key={resetVersion} companyId={companyId} assumptions={assumptions} impact={impact}
              onSaved={(name) => setNotice(`Saved “${name}”.`)} />
          </div>
        </SectionTitle>
        <div className={styles.simulator}>
          <div className={styles.assumptions}>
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
        </div>
        {isDemo && computed.refinancedPrincipal > 0 && <div className={styles.notice}>
          <p>Demo assumption · Extending the term by at least <span className="mono">12</span> months moves <span className="mono">{money(computed.refinancedPrincipal)} Cr</span> of scheduled principal beyond the current year. This changes current liabilities without adding cash.</p>
        </div>}
        {notice && <div className={styles.notice} role="status"><Check size={15} />{notice}</div>}
      </section>
      <DebtLedger loans={loans} impact={impact} />
    </>
  );
}
