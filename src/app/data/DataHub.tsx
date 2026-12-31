"use client";

import { ByokModal } from "@/components/pilot/ByokModal";
import { getByokHeaders } from "@/lib/byok";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, RefreshCw, Save } from "lucide-react";
import { updateCompanyProfile } from "@/app/actions/data";
import type { Intake } from "@/db/repository";
import { CovenantEditor } from "@/components/pilot/CovenantEditor";
import { PageTitle } from "@/components/pilot/Panel";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { distress, fieldLabel, kinds, rowKeys, type DraftRecord, type ReviewDocument } from "@/lib/drafts";
import { covenantsNotAssessed, itemFromHash, profileItems, type ProfileItem } from "@/lib/readiness";
import type { Workspace } from "@/lib/workspace";
import { Block } from "./Block";
import { Completeness } from "./Completeness";
import { Forecast } from "./Forecast";
import { Importer, useActiveAI, type ServerAI } from "./Importer";
import { Reconciliation } from "./Reconciliation";
import { Review } from "./Review";
import { CompanySetup, SignInPrompt } from "./CompanySetup";
import styles from "./data.module.css";

function Profile({ intake }: { intake: Intake }) {
  const { company, baseline } = intake;
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setNotice("");
    start(async () => {
      try {
        const response = await updateCompanyProfile(company.id, baseline, {
          name: fields.get("name"), industry: fields.get("industry"),
          fiscalYearEnd: fields.get("fiscalYearEnd"), painPoints: fields.getAll("painPoints"),
        });
        setNotice(response.ok ? "Profile saved" : response.error);
      } catch { setNotice("Could not save. Retry when connected."); }
    });
  }
  return (
    <form onSubmit={submit} onChange={() => setNotice("")}>
      <Block letter="A" title="Company profile" actions={
        <div className={styles.inline}>
          <span role="status" className={notice === "Profile saved" ? "good" : "bad"}>{notice}</span>
          <button className="btn" disabled={pending}><Save size={14} />{pending ? "Saving…" : "Save profile"}</button>
        </div>
      }>
        <fieldset disabled={pending} className={styles.profile}>
          <div className={styles.details}>
            <label>Company name<input required name="name" maxLength={120} defaultValue={company.name} /></label>
            <label>Industry<input required name="industry" maxLength={120} defaultValue={company.industry} /></label>
            <label>Fiscal year end <span className="muted">(MM-DD)</span>
              <input required name="fiscalYearEnd" className="mono" maxLength={5} defaultValue={company.fiscalYearEnd} />
            </label>
          </div>
          <div className={styles.pain}>
            <span className="eyebrow muted">Distress signals</span>
            {Object.entries(distress).map(([value, label]) => (
              <label key={value}>
                <input type="checkbox" name="painPoints" value={value} defaultChecked={company.painPoints.includes(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </Block>
    </form>
  );
}

function Failed({ doc, companyId, ai }: { doc: ReviewDocument; companyId: string; ai: ServerAI }) {
  const router = useRouter();
  const { userId, provider } = useActiveAI(ai);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function retry(manual?: true) {
    setBusy(true);
    try {
      const response = await fetch("/api/upload", {
        method: "POST", redirect: "error", headers: { "Content-Type": "application/json", ...getByokHeaders(userId) },
        body: JSON.stringify({ provider, companyId, documentId: doc.id, revision: doc.revision, manual }),
      });
      const result = await response.json();
      setMessage(result.error ?? "");
      router.refresh();
    } catch { setMessage("Could not connect. Retry when online."); }
    finally { setBusy(false); }
  }
  return (
    <div className={styles.message}>
      <span className="dot bad" />
      <strong>{doc.canRetry ? "Mapping failed" : "Parsing failed"}</strong>
      <span role="alert">{message || doc.error}</span>
      {doc.canRetry ? <>
        <button className="btn" onClick={() => retry()} disabled={busy}><RefreshCw size={13} />{busy ? "Working…" : "Retry mapping"}</button>
        {doc.isPdf && <button className="btn" onClick={() => retry(true)} disabled={busy}>Enter figures manually</button>}
      </> : doc.isPdf && <span className="muted">Upload the same file again to read its pages as images or enter its figures manually.</span>}
    </div>
  );
}

export function SandboxDataHub({ ai, signedIn }: { ai: ServerAI; signedIn: boolean }) {
  const { workspace, activePresetId, year, resetVersion } = useSandbox();
  return <>
    <PageTitle title="Data Hub" period={year} />
    {signedIn ? <CompanySetup expanded /> : <SignInPrompt />}
    <PreviewHub key={activePresetId + resetVersion} signedIn={signedIn} company={workspace.company} ai={ai} />
  </>;
}

function PreviewHub({ company, ai, signedIn }: { company: Intake["company"]; ai: ServerAI; signedIn: boolean }) {
  const [records, preview] = useState<DraftRecord[]>([]);
  return <>
    <Block letter="A" title={company.name} actions={<span className="eyebrow muted">Read-only preset</span>}>
      <div className={styles.profile}>
        <p>{company.industry} · Financial year ends <span className="mono">{company.fiscalYearEnd}</span></p>
        <div className={styles.pain}>
          <span className="eyebrow muted">Distress signals</span>
          {Object.entries(distress).filter(([key]) => company.painPoints.includes(key)).map(([key, text]) =>
            <span key={key}><Check size={13} aria-hidden className="inline mr-1"/>{text}</span>)}
        </div>
      </div>
    </Block>
    {!signedIn && <div className={styles.health} role="status"><span className="dot good" />Sandbox Co-Pilot active · Sign in for private documents <ByokModal placement="data" /></div>}
    {signedIn && <><Importer ai={ai} preview={preview} previewReady={records.length > 0} />
    <Block letter="C" title="Document preview" actions={records.length > 0 &&
      <button className="btn" onClick={() => preview([])}>Clear preview</button>}>
      <p className={styles.disclosure}>Preview your own company’s figures here. The preview is cleared when you leave this page. Use a private workspace to verify and save records.</p>
      {records.length > 0 && <div className="table-scroll">
        <table className="ledger">
          <thead><tr><th>Record</th><th>Field</th><th>Value</th><th>Confidence</th><th>Source</th></tr></thead>
          <tbody>{records.map((row, index) => rowKeys(row.kind).map(field => {
            const cell = row.fields[field];
            return <tr key={index + field}>
              <td>{kinds[row.kind]} · {index + 1}</td><td>{fieldLabel(field)}</td><td>{cell?.value ?? "—"}</td>
              <td className={cell?.confidence === "high" ? "good" : "watch"}>{cell?.confidence ?? "unavailable"}</td>
              <td>{cell?.location ?? "—"}</td>
            </tr>;
          }))}</tbody>
        </table>
      </div>}
    </Block></>}
  </>;
}

export function DataHub({ intake, workspace, ai }: { intake: Intake; workspace: Workspace; ai: ServerAI }) {
  const { queue, company, history } = intake;
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [target, setTarget] = useState<ProfileItem | null>(null);
  const [scheduling, setScheduling] = useState(false);
  function open(item: ProfileItem | null) {
    setTarget(item);
    if (item === "cashSchedule") setScheduling(true);
  }
  // Other modules link here with a record in the hash. The server never sees it, so read it after hydration.
  useEffect(() => {
    const read = () => open(itemFromHash(window.location.hash));
    queueMicrotask(read);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const warnings = workspace.issues.length + Number(workspace.debtPosition.status === "required");
  const doc = queue.find(item => item.id === selected) ?? queue[0];
  const pending = queue.filter(item => !item.error).length;
  return (
    <>
      <header className="page-title">
        <h1>Data Hub</h1>
        <div className="page-context"><span className="period">{company.isDemo ? "Synthetic demo" : company.name}</span>INR in crores</div>
      </header>
      <Completeness readiness={workspace.readiness} completeness={workspace.completeness} history={workspace.history} onOpen={open} />
      <CompanySetup expanded={false} />
      <Profile intake={intake} />
      <Importer key={history.length} target={target} companyId={company.id} ai={ai} open={id => {
        setNotice("");
        if (!dirty) setSelected(id);
      }} />
      <Block letter="C" title="Review & Confirm" actions={<span className={styles.count}>
        <span className={"dot " + (pending ? "watch" : "good")} />{pending} awaiting review
      </span>}>
        {notice && <div className={styles.message} role="status"><Check className="good" size={16}/>{notice}</div>}
        {doc ? <>
          <div className={styles.queue}>
            <label className="eyebrow muted" htmlFor="document">Document</label>
            <select id="document" value={doc.id} disabled={dirty} onChange={e => { setSelected(e.target.value); setNotice(""); }}>
              {queue.map(item => <option key={item.id} value={item.id}>
                {item.fileName} · {item.error ? "Failed" : item.rows.length === 1 ? "1 record" : item.rows.length + " records"}
              </option>)}
            </select>
          </div>
          {doc.error ? <Failed key={doc.id} doc={doc} companyId={company.id} ai={ai}/> :
            <Review doc={doc} intake={intake} key={doc.id + "-" + doc.revision}
              dirty={dirty} onDirty={changed => {
                if (changed) { setSelected(doc.id); setNotice(""); }
                setDirty(changed);
              }}
              onDone={confirmed => {
                setNotice(confirmed ? doc.fileName + " confirmed. Each module with verified records now uses it." : "Corrections saved for review.");
                setDirty(false);
                if (confirmed) setTarget(null);
              }} />}
        </> : <div className={styles.empty}>
          <Check size={20} className="good" />
          <div><strong>No outstanding drafts</strong><p>Imported figures appear here before they reach the financial profile.</p></div>
        </div>}
      {history.length > 0 && <details className={styles.history}>
          <summary>Confirmed documents <span className="mono">({history.length})</span></summary>
          {history.map(item => <p key={item.id}><FileText size={14}/>{item.fileName}<span className="mono muted">{item.createdAt.slice(0, 10)}</span></p>)}
        </details>}
      </Block>
      <Block letter="D" id="reconciliation" title="Financial Reconciliation" actions={<span className={styles.count}>
        <span className={"dot " + (warnings ? "watch" : "good")} />{warnings} {warnings === 1 ? "warning" : "warnings"}
      </span>}>
        <Reconciliation workspace={workspace} baseline={intake.baseline} />
      </Block>
      <Block letter="E" id={profileItems.cashSchedule.hash} title="Weekly cash schedule">
        <Forecast key={(workspace.schedule?.weeklyScheduleJson[0]?.weekStart ?? "new") + workspace.readiness.cashSchedule}
          workspace={workspace} baseline={intake.baseline} open={scheduling} onToggle={setScheduling} />
      </Block>
      <Block letter="F" id="covenants" title="Covenants" actions={<span className={styles.count}>
        <span className={"dot " + (workspace.covenants.length ? "good" : "watch")} />{workspace.covenants.length
          ? workspace.covenants.length + " on file" : covenantsNotAssessed}</span>}>
        {workspace.loans.length ? <CovenantEditor companyId={company.id} loans={workspace.loans} covenants={workspace.covenants} />
          : <p className={styles.message}>Confirm a loan ledger first. Each covenant belongs to a facility in it.</p>}
      </Block>
    </>
  );
}
