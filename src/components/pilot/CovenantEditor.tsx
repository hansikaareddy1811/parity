"use client";

import { useState, useTransition, type FormEvent } from "react";
import { saveCovenants } from "@/app/actions/debt";
import { covenantRules, limitText, parseLimit, readLimits, type CovenantLimits, type CovenantMetric } from "@/lib/covenants";
import type { Workspace } from "@/lib/workspace";
import styles from "./CovenantEditor.module.css";

type Loan = Pick<Workspace["loans"][number], "id" | "lenderName">;
type Notice = { loanId: string; text: string; error: boolean };

function Facility({ loan, saved, notice, companyId, onNotice }: {
  loan: Loan; saved: CovenantLimits; notice: Notice | null; companyId: string; onNotice: (notice: Notice | null) => void;
}) {
  const [draft, setDraft] = useState(() => Object.fromEntries(covenantRules.map(({ metric }) =>
    [metric, limitText(saved[metric])])) as Record<CovenantMetric, string>);
  const [pending, start] = useTransition();
  const next = Object.fromEntries(covenantRules.map(({ metric }) => [metric, parseLimit(draft[metric])])) as CovenantLimits;
  const invalid = (metric: CovenantMetric) => draft[metric].trim() !== "" && next[metric] === null;
  const wrong = covenantRules.some(({ metric }) => invalid(metric));
  const dirty = covenantRules.some(({ metric }) => draft[metric].trim() !== limitText(saved[metric]));
  const count = covenantRules.filter(({ metric }) => saved[metric] !== null).length;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || wrong || !dirty) return;
    onNotice(null);
    start(async () => {
      let result: Awaited<ReturnType<typeof saveCovenants>>;
      try { result = await saveCovenants(companyId, loan.id, saved, next); }
      catch { result = { ok: false, error: "Could not save these covenants. Check your connection and try again." }; }
      const confirmation = covenantRules.some(({ metric }) => next[metric] !== null)
        ? "Covenants saved. Breaches are tested against them now." : "Covenants removed for this lender.";
      onNotice({ loanId: loan.id, text: result.ok ? confirmation : result.error, error: !result.ok });
    });
  }
  return (
    <form className={styles.facility} aria-label={"Covenants for " + loan.lenderName} onSubmit={submit}>
      <header><strong>{loan.lenderName}</strong>
        <span className="muted">{count ? count + (count === 1 ? " covenant" : " covenants") : "No covenants on file"}</span></header>
      <div className={styles.fields}>
        {covenantRules.map(({ metric, label }) => <label key={metric}>{label}
          <span>
            <input value={draft[metric]} inputMode="decimal" autoComplete="off" maxLength={12} placeholder="None" disabled={pending}
              aria-invalid={invalid(metric) || undefined} onChange={event => setDraft({ ...draft, [metric]: event.target.value })} />
            <i aria-hidden>×</i>
          </span>
        </label>)}
        <button className="btn" disabled={pending || !dirty || wrong}>{pending ? "Saving…" : "Save"}</button>
      </div>
      {wrong ? <p role="alert" className="bad">Enter each limit as a multiple above zero, such as 1.25. Leave it blank if there is none.</p>
        : notice && <p role="status" className={notice.error ? "bad" : "good"}>{notice.text}</p>}
    </form>
  );
}

/** Covenant terms for each verified facility. Clearing a limit removes that covenant. */
export function CovenantEditor({ companyId, loans, covenants }: {
  companyId: string; loans: readonly Loan[]; covenants: Workspace["covenants"];
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  return <div>
    {loans.map(loan => {
      const saved = readLimits(covenants, loan.id);
      return <Facility key={loan.id + JSON.stringify(saved)} loan={loan} saved={saved} companyId={companyId}
        notice={notice?.loanId === loan.id ? notice : null} onNotice={setNotice} />;
    })}
  </div>;
}
