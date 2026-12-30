"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, Check, FileSpreadsheet, FileText, RefreshCw, Save, Upload, X } from "lucide-react";
import { updateCompanyProfile } from "@/app/actions/data";
import type { Intake } from "@/db/repository";
import { PageTitle } from "@/components/pilot/Panel";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { distress, fieldLabel, kinds, rowKeys, type DraftRecord, type ReviewDocument } from "@/lib/drafts";
import { Forecast } from "./Forecast";
import { Review } from "./Review";
import { CompanySetup, SignInPrompt } from "./CompanySetup";
import styles from "./data.module.css";

function Block({ letter, title, actions, children }: {
  letter: string; title: string; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="section-title">
        <h2><span className={styles.letter}>{letter}</span>{title}</h2>{actions}
      </div>
      {children}
    </section>
  );
}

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

function Connection({ provider }: { provider: string }) {
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    fetch("/api/copilot", { cache: "no-store" }).then(r => r.json()).then(data => {
      if (active) setStatus(data.provider === provider ? data : { ok: false, message: "Provider changed. Reload Data Hub." });
    }).catch(() => {
      if (active) setStatus({ ok: false, message: "Could not check AI. Ledger imports are still available." });
    });
    return () => { active = false; };
  }, [provider, attempt]);
  return (
    <div className={styles.health} role="status">
      <span className={"dot " + (status?.ok ? "good" : "watch")} />
      <span>{status?.message ?? "Checking AI connection…"}</span>
      {status && !status.ok && <button type="button" onClick={() => { setStatus(null); refresh(n => n + 1); }}>
        <RefreshCw size={12} /> Recheck
      </button>}
    </div>
  );
}

// Validate the preview payload before putting external values into a table.
const previewRecords = z.array(z.object({
  kind: z.enum(Object.keys(kinds) as DraftRecord["kind"][]),
  fields: z.record(z.string(), z.object({
    value: z.string().nullable(), confidence: z.enum(["high", "medium", "low"]),
    sourceExcerpt: z.string(), location: z.string(),
  })),
})).min(1);

function Importer({ companyId, provider, open, preview, previewReady }: {
  previewReady?: boolean;
  companyId?: string; provider: string; open?: (id: string) => void; preview?: (rows: DraftRecord[]) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imported, setImported] = useState(false);
  const notice = previewReady ? "Preview ready. These rows are separate from the demo."
    : imported ? "Imported for review. Check each record below before confirming." : "";
  function choose(f?: File) {
    if (busy) return;
    setImported(false);
    preview?.([]);
    if (picker.current) picker.current.value = "";
    const valid = !f || (/\.(pdf|xlsx|csv)$/i.test(f.name) && f.size <= 10485760 && f.size > 0);
    setFile(valid && f ? f : null);
    setError(valid ? "" : "Choose one nonempty PDF, XLSX or CSV up to 10 MB.");
  }
  const pdf = file?.name.toLowerCase().endsWith(".pdf");
  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("provider", provider);
      if (companyId) form.set("companyId", companyId);
      const r = await fetch("/api/upload", {
        method: "POST", body: form, headers: preview ? { "X-Parity-Preview": "1" } : undefined,
      });
      const data = await r.json();
      if (preview && r.ok) {
        preview(previewRecords.parse(data.records));
        setFile(null);
        return;
      }
      if (typeof data.documentId === "string" && data.documentId && open) {
        open(data.documentId);
        router.refresh();
        setFile(null);
      }
      if (!r.ok) setError(typeof data.error === "string" ? data.error : "Import failed. Please retry.");
      else if (typeof data.documentId === "string" && data.documentId) setImported(true);
      else setError("Could not confirm the import. Refresh Data Hub before you retry.");
    } catch { setError("Could not upload this file. Check your connection and retry."); }
    finally { setBusy(false); }
  }
  return (
    <Block letter="B" title="Document intake" actions={<span className="eyebrow muted">PDF · XLSX · CSV / 10 MB</span>}>
      <div className={styles.import}>
        <div onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
          onDrop={e => {
            e.preventDefault();
            setDragging(false);
            if (busy) return;
            if (e.dataTransfer.files.length === 1) choose(e.dataTransfer.files[0]);
            else { choose(); setError("Choose one file at a time."); }
          }} className={styles.drop} data-drag={dragging}>
          <input ref={picker} type="file" hidden accept=".xlsx,.csv,.pdf" onChange={e => choose(e.target.files?.[0])} />
          {file ? <>
            <FileText size={25} strokeWidth={1.4} />
            <div className={styles.filename}>
              <strong>{file.name}</strong>
              <p>{pdf ? "Extract text locally, then map with " + provider + "." : "Parse ledger locally without AI."}</p>
            </div>
            <button className="btn primary" disabled={busy} onClick={upload}>
              {busy ? pdf ? "Parsing & mapping…" : "Parsing ledger…" : preview ? "Preview document" : "Import for review"}
            </button>
            <button className="icon-button" disabled={busy} onClick={() => choose()} aria-label="Remove file"><X size={16}/></button>
          </> : <button type="button" onClick={() => picker.current?.click()} className={styles.browse}>
            <Upload size={24} strokeWidth={1.5} />
            <span><strong>Drop a document here or <u>browse files</u></strong>
              <span>Searchable financial statement or completed ledger</span></span>
          </button>}
        </div>
        <div className={styles.templates}>
          <div className="eyebrow muted">Download templates</div>
          {["Loan", "Project"].map(label => (
            <a key={label} href={"/api/templates/" + label.toLowerCase() + "-ledger-template.xlsx"} download>
              <FileSpreadsheet size={16} /><span>{label} ledger</span><small className="mono muted">XLSX</small><ArrowDownToLine size={15} />
            </a>
          ))}
        </div>
      </div>
      <div className={styles.mapping}>
        <p>{preview ? "The server parses this file without saving it." : "Ledgers stay local."} {provider === "ollama" ? "Ollama maps PDF text locally."
          : "Selected PDF text will be sent to " + provider + " for cloud mapping."}</p>
        {preview ? <div className={styles.health} role="status">
          <span className="dot good" />Sandbox Co-Pilot active · Connect local Ollama or Groq via env for custom PDFs
        </div> : <Connection provider={provider} />}
      </div>
      {(error || notice) && <div className={styles.message} role="status">
        <span className={"dot " + (error ? "bad" : "good")} />{error || notice}
      </div>}
    </Block>
  );
}

function Failed({ doc, companyId, provider }: { doc: ReviewDocument; companyId: string; provider: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    try {
      const response = await fetch("/api/upload", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, companyId, documentId: doc.id, revision: doc.revision }),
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
      {doc.canRetry && <button className="btn" onClick={retry} disabled={busy}>
        <RefreshCw size={13} />{busy ? "Mapping…" : "Retry mapping"}
      </button>}
    </div>
  );
}

export function SandboxDataHub({ provider, signedIn }: { provider: string; signedIn: boolean }) {
  const { workspace, activePresetId, year, resetVersion } = useSandbox();
  return <>
    <PageTitle title="Data Hub" period={year} />
    {signedIn ? <CompanySetup expanded /> : <SignInPrompt />}
    <PreviewHub key={activePresetId + resetVersion} signedIn={signedIn} company={workspace.company} provider={provider} />
  </>;
}

function PreviewHub({ company, provider, signedIn }: { company: Intake["company"]; provider: string; signedIn: boolean }) {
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
    {!signedIn && <div className={styles.health} role="status"><span className="dot good" />Sandbox Co-Pilot active · Sign in for private documents</div>}
    {signedIn && <><Importer provider={provider} preview={preview} previewReady={records.length > 0} />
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

export function DataHub({ intake, provider }: { intake: Intake; provider: string }) {
  const { queue, company, history } = intake;
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const doc = queue.find(item => item.id === selected) ?? queue[0];
  const pending = queue.filter(item => !item.error).length;
  return (
    <>
      <header className="page-title">
        <h1>Data Hub</h1>
        <div className="page-context"><span className="period">{company.isDemo ? "Synthetic demo" : company.name}</span>INR in crores</div>
      </header>
      <CompanySetup expanded={false} />
      <Profile intake={intake} />
      <Importer key={history.length} companyId={company.id} provider={provider} open={id => {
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
          {doc.error ? <Failed key={doc.id} doc={doc} companyId={company.id} provider={provider}/> :
            <Review doc={doc} intake={intake} key={doc.id + "-" + doc.revision}
              dirty={dirty} onDirty={changed => {
                if (changed) { setSelected(doc.id); setNotice(""); }
                setDirty(changed);
              }}
              onDone={confirmed => {
                setNotice(confirmed ? doc.fileName + (intake.needsForecast ? " confirmed. Complete your cash schedule below." : " confirmed. All modules now use the updated profile.") : "Corrections saved for review.");
                setDirty(false);
              }} />}
        </> : <div className={styles.empty}>
          <Check size={20} className="good" />
          <div><strong>No outstanding drafts</strong><p>Imported figures appear here before they reach the financial profile.</p></div>
        </div>}
        {intake.needsForecast && <Forecast intake={intake} />}
      {history.length > 0 && <details className={styles.history}>
          <summary>Confirmed documents <span className="mono">({history.length})</span></summary>
          {history.map(item => <p key={item.id}><FileText size={14}/>{item.fileName}<span className="mono muted">{item.createdAt.slice(0, 10)}</span></p>)}
        </details>}
      </Block>
    </>
  );
}
