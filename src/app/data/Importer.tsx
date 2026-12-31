"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { ArrowDownToLine, FileSpreadsheet, FileText, Upload, X } from "lucide-react";
import { ByokModal, useByok } from "@/components/pilot/ByokModal";
import { getByokHeaders, isProvider, isVisionModel, providers } from "@/lib/byok";
import { parsePageRange, visualLimit, type PageReading, type Reading } from "@/lib/document-reading";
import { kinds, type DraftRecord } from "@/lib/drafts";
import { closePdf, openPdf, recoverPages, renderPng, type PDFDocumentProxy } from "@/lib/pdf-browser";
import { itemKeys, profileItems, type ProfileItem } from "@/lib/readiness";
import { Block } from "./Block";
import { ScanPanel, type Scan } from "./ScanPanel";
import styles from "./data.module.css";

export type ServerAI = { provider: string; model: string; vision: boolean };
export function useActiveAI(server: ServerAI) {
  const { userId, provider, model } = useByok();
  const active = provider && model ? { provider: provider as string, model, vision: isVisionModel(provider, model) } : server;
  return { ...active, userId, label: isProvider(active.provider) ? providers[active.provider].label : active.provider };
}

// Validate the preview payload before putting external values into a table.
const previewRecords = z.array(z.object({
  kind: z.enum(Object.keys(kinds) as DraftRecord["kind"][]),
  fields: z.record(z.string(), z.object({
    value: z.string().nullable(), confidence: z.enum(["high", "medium", "low"]),
    sourceExcerpt: z.string(), location: z.string(),
  })),
})).min(1);

/** A message that is safe and useful to show as written. */
class Notice extends Error {}
const unopened = (error: unknown) => new Notice(error instanceof Error && error.name === "PasswordException"
  ? "This PDF is locked. Save an unlocked copy and upload it again."
  : "This PDF could not be opened. Try saving it again from its source, or enter the figures manually.");

type Submission = { reading?: Reading; manual?: boolean; staged?: boolean };

export function Importer({ companyId, ai: server, open, preview, previewReady, target }: {
  previewReady?: boolean; target?: ProfileItem | null;
  companyId?: string; ai: ServerAI; open?: (id: string) => void; preview?: (rows: DraftRecord[]) => void;
}) {
  const ai = useActiveAI(server);
  const { provider, userId } = ai;
  const picker = useRef<HTMLInputElement>(null);
  const opened = useRef<PDFDocumentProxy | null>(null);
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [imported, setImported] = useState(false);
  const [force, setForce] = useState(false);
  const [range, setRange] = useState("");
  const [scan, setScan] = useState<Scan | null>(null);
  const notice = previewReady ? "Preview ready. These rows are separate from the demo."
    : imported ? "Imported for review. Check each record below before confirming." : "";
  const pdf = file?.name.toLowerCase().endsWith(".pdf") ?? false;

  function release() {
    if (opened.current) void closePdf(opened.current);
    opened.current = null;
  }
  useEffect(() => release, []);

  function choose(f?: File) {
    if (busy) return;
    release();
    setImported(false);
    setScan(null);
    setRange("");
    setForce(false);
    preview?.([]);
    if (picker.current) picker.current.value = "";
    const valid = !f || (/\.(pdf|xlsx|csv)$/i.test(f.name) && f.size <= 10485760 && f.size > 0);
    setFile(valid && f ? f : null);
    setError(valid ? "" : "Choose one nonempty PDF, XLSX or CSV up to 10 MB.");
  }

  async function pdfFor(source: File) {
    try {
      return opened.current ??= await openPdf(await source.arrayBuffer());
    } catch (error) { throw unopened(error); }
  }

  const requestHeaders = () => ({ ...(pdf ? getByokHeaders(userId) : {}), ...(preview ? { "X-Parity-Preview": "1" } : {}) });

  async function send(source: File, { reading, manual, staged }: Submission) {
    const form = new FormData();
    form.set("file", source);
    form.set("provider", provider);
    if (companyId) form.set("companyId", companyId);
    if (reading) form.set("reading", JSON.stringify(reading));
    if (manual) form.set("manual", "1");
    if (staged) form.set("staged", "1");
    const response = await fetch("/api/upload", { method: "POST", body: form, redirect: "error", headers: requestHeaders() });
    const data = await response.json().catch(() => ({}));
    // The host can refuse a large body before the application sees it.
    if (response.status === 413 && !data.error) {
      throw new Notice("This server accepts smaller files. Save only the financial statement pages, up to about 4 MB, and upload those.");
    }
    return { response, data };
  }

  function finish({ response, data }: Awaited<ReturnType<typeof send>>) {
    if (preview && response.ok) {
      preview(previewRecords.parse(data.records));
      setFile(null);
      setScan(null);
      return release();
    }
    if (typeof data.documentId === "string" && data.documentId && open) {
      open(data.documentId);
      router.refresh();
      setFile(null);
      setScan(null);
      release();
    }
    if (!response.ok) throw new Notice(typeof data.error === "string" ? data.error : "Import failed. Please retry.");
    if (typeof data.documentId !== "string" || !data.documentId) {
      throw new Notice("Could not confirm the import. Refresh Data Hub before you retry.");
    }
    setImported(true);
  }

  async function run(label: string, work: (source: File) => Promise<void>) {
    if (!file || busy) return;
    setBusy(label);
    setError("");
    try { await work(file); }
    catch (error) {
      setError(error instanceof Notice ? error.message : "Could not upload this file. Check your connection and retry.");
    } finally { setBusy(""); }
  }

  const upload = () => run(pdf ? "Reading pages…" : "Parsing ledger…", async source => {
    let only: number[] | undefined;
    let pageCount = 0;
    if (pdf && (force || range.trim())) {
      pageCount = (await pdfFor(source)).numPages;
      const chosen = range.trim() ? parsePageRange(range, pageCount) : undefined;
      if (chosen === null) throw new Notice("Enter pages from 1 to " + pageCount + ", such as 84-92, 101.");
      only = chosen;
    }
    if (force && pdf) {
      const next: Scan = { pageCount, only, pages: [], read: [], forced: true,
        scanned: only ?? Array.from({ length: pageCount }, (_, index) => index + 1) };
      if (!ai.vision || next.scanned.length > visualLimit) return setScan(next);
      return readVisually(source, next, next.scanned);
    }
    const first = await send(source, { staged: pdf, reading: only && { pageCount, pages: [], only } });
    if (first.data.extractionStatus !== "needs_reading") return finish(first);
    const weak = z.array(z.number()).nullable().parse(first.data.weakPages);
    const doc = await pdfFor(source);
    const recovered = await recoverPages(doc, weak ?? only ?? null, (done, total) => setBusy("Checking page " + done + " of " + total + "…"));
    const next: Scan = { ...recovered, only, read: [] };
    if (next.scanned.length) return setScan(next);
    setBusy("Mapping figures…");
    finish(await send(source, { reading: readingFrom(next) }));
  });

  function readingFrom(from: Scan, read: PageReading[] = from.read): Reading {
    const visual = new Set(read.map(row => row.page));
    return { pageCount: from.pageCount, pages: [...from.pages.filter(row => !visual.has(row.page)), ...read],
      ...(from.only ? { only: from.only } : {}) };
  }

  // Two pages at a time. Pages already read are kept, so a retry resumes where it stopped.
  async function readVisually(source: File, from: Scan, pages: number[]) {
    const doc = await pdfFor(source);
    const read = from.read.filter(row => pages.includes(row.page));
    const waiting = pages.filter(page => !read.some(row => row.page === page));
    let failure: unknown;
    setBusy("Reading page " + (read.length + 1) + " of " + pages.length + " with " + ai.label + "…");
    await Promise.all([0, 1].map(async () => {
      for (let page = waiting.shift(); page && !failure; page = waiting.shift()) {
        try {
          const form = new FormData();
          form.set("image", await renderPng(doc, page), "page.png");
          form.set("page", String(page));
          form.set("text", from.pages.find(row => row.page === page)?.text.slice(0, 6000) ?? "");
          const response = await fetch("/api/upload/ocr", { method: "POST", body: form, redirect: "error", headers: requestHeaders() });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || typeof data.text !== "string") {
            throw new Notice(typeof data.error === "string" ? data.error : "Page " + page + " could not be read. Please retry.");
          }
          read.push({ page, method: "ocr", text: data.text });
          if (read.length < pages.length) setBusy("Reading page " + (read.length + 1) + " of " + pages.length + " with " + ai.label + "…");
        } catch (error) { failure ??= error; }
      }
    }));
    const next = { ...from, read };
    if (failure) {
      setScan(next);
      throw failure;
    }
    setBusy("Mapping figures…");
    const result = await send(source, { reading: readingFrom(next, read) });
    if (!result.response.ok) setScan(next);
    finish(result);
  }

  const enterManually = () => run("Preparing review…", async source => finish(await send(source, { manual: true })));

  return (
    <Block letter="B" title="Document intake" actions={<span className="eyebrow muted">PDF · XLSX · CSV / 10 MB</span>}>
      {companyId && itemKeys.filter(item => item !== "cashSchedule").map(item =>
        <span key={item} id={profileItems[item].hash} className={styles.anchor} />)}
      {target && target !== "cashSchedule" && <p className={styles.target} role="status">
        <span className="dot watch" /><span><b>{profileItems[target].label}</b> · {target === "loanLedger" || target === "projectLedger"
          ? "Fill in the " + profileItems[target].label.toLowerCase() + " template, then upload it here."
          : "Upload the consolidated statement as a digital or scanned PDF."}</span>
      </p>}
      <div className={styles.import}>
        <div>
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
                <p>{pdf ? provider === "local" ? "Add an AI key to map PDF text." : "Extract text locally, then map with " + provider + "." : "Parse ledger locally without AI."}</p>
              </div>
              <button className="btn primary" disabled={!!busy || !!scan} onClick={upload}>
                {busy || (preview ? "Preview document" : "Import for review")}
              </button>
              <button className="icon-button" disabled={!!busy} onClick={() => choose()} aria-label="Remove file"><X size={16}/></button>
            </> : <button type="button" onClick={() => picker.current?.click()} className={styles.browse}>
              <Upload size={24} strokeWidth={1.5} />
              <span><strong>Drop a document here or <u>browse files</u></strong>
                <span>Digital or scanned financial statement, or a completed ledger</span></span>
            </button>}
          </div>
          {pdf && !scan && <fieldset className={styles.reading} disabled={!!busy}>
            <label>Pages <input value={range} onChange={e => setRange(e.target.value)} placeholder="All, or 84-92, 101" maxLength={120} /></label>
            <label><input type="checkbox" checked={force} onChange={e => setForce(e.target.checked)} /> Force Visual OCR</label>
            {!preview && <button type="button" onClick={enterManually}>Enter figures manually</button>}
          </fieldset>}
        </div>
        <div className={styles.templates}>
          <div className="eyebrow muted">Download templates</div>
          {["Loan", "Project"].map(label => {
            const file = "/api/templates/" + label.toLowerCase() + "-ledger-template";
            return <p key={label}>
              <FileSpreadsheet size={16} aria-hidden /><span>{label} ledger</span>
              {["XLSX", "CSV"].map(format => <a key={format} href={file + "." + format.toLowerCase()} download aria-label={label + " ledger template " + format}>
                {format} <ArrowDownToLine size={13} aria-hidden /></a>)}
            </p>;
          })}
          <p className="muted">Covenant columns are optional.</p>
        </div>
      </div>
      {scan && <ScanPanel key={scan.scanned.join()} scan={scan} ai={ai} busy={busy} manual={!preview}
        onRead={pages => run("Rendering pages…", source => readVisually(source, scan, pages))}
        onSkip={() => run("Mapping figures…", async source => finish(await send(source, { reading: readingFrom(scan) })))}
        onManual={enterManually} />}
      <div className={styles.mapping}>
        <p>{preview ? "The server parses this file without saving it." : "Ledgers stay local."} {provider === "local" ? "PDF mapping needs an AI key." : provider === "ollama" ? "Ollama maps PDF text locally."
          : "Selected PDF text will be sent to " + provider + " for cloud mapping. A scanned page is sent as an image only when you choose to read it."}</p>
        <ByokModal placement="data" />
      </div>
      {(error || notice) && <div className={styles.message} role="status">
        <span className={"dot " + (error ? "bad" : "good")} />{error || notice}
      </div>}
    </Block>
  );
}
