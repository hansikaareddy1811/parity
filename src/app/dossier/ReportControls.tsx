"use client";

import { ChevronDown, FileSpreadsheet, FileText, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ComputedSandboxState } from "@/sandbox/types";
import styles from "./dossier.module.css";

type SandboxSelection = {
  computed: ComputedSandboxState;
  scenarioName: string;
  onSelect: (id: string) => void;
};

type Controls = {
  scenarios: { id: string; name: string }[];
  selected: string;
} & ({ revision: string; sandbox?: never } | { sandbox: SandboxSelection; revision?: never });

// These renderers emit a PDF trailer and an Excel ZIP with no archive comment.
// Check both ends so a truncated HTTP 200 never gets offered as a complete report.
async function completeReport(blob: Blob, format: "pdf" | "excel") {
  const type = blob.type.split(";")[0]?.trim();
  if (format === "pdf") {
    return type === "application/pdf" && await blob.slice(0, 5).text() === "%PDF-" &&
      (await blob.slice(-32).text()).trimEnd().endsWith("%%EOF");
  }
  return type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" &&
    await blob.slice(0, 4).text() === "PK\u0003\u0004" && await blob.slice(-22, -18).text() === "PK\u0005\u0006";
}

function postProjection(url: string, { computed, scenarioName }: SandboxSelection, signal: AbortSignal) {
  // Send only the choices this report prints. Other saved scenarios stay in the browser.
  const { workspace, overlay, scorecard, portfolio, survival, debt } = computed;
  return fetch(url, {
    method: "POST", signal,
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workspace, scenarioName, year: computed.base.periodLabel,
      computed: {
        scorecard, portfolio, survival, debt,
        overlay: { ...overlay, savedScenarios: [], missionDismissed: false },
      },
    }),
  });
}

export function ReportControls({ scenarios, selected, revision, sandbox }: Controls) {
  const router = useRouter();
  const [switching, start] = useTransition();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function select(id: string) {
    setError("");
    if (sandbox) return sandbox.onSelect(id);
    start(() => router.replace("/dossier?scenarioId=" + id, { scroll: false }));
  }

  async function download(format: "pdf" | "excel") {
    const request = new AbortController();
    pending.current = request;
    setBusy(format);
    setError("");
    try {
      const url = "/api/export/" + format;
      const response = sandbox
        ? await postProjection(url, sandbox, request.signal)
        : await fetch(url + "?" + new URLSearchParams({ scenarioId: selected, revision }), { cache: "no-store", signal: request.signal });
      if (!response.ok) {
        setError([404, 409].includes(response.status)
          ? "The report changed. Refresh the preview before exporting."
          : "Could not generate the file. Please try again.");
        return;
      }
      const blob = await response.blob();
      if (!await completeReport(blob, format)) {
        setError("The report is incomplete or has the wrong format. Please try again.");
        return;
      }
      if (request.signal.aborted) return;
      const file = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = file;
      anchor.download = "turnaround-dossier." + (format === "pdf" ? "pdf" : "xlsx");
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(file), 30000);
    } catch {
      if (!request.signal.aborted) setError("Could not download the file. Check your connection and try again.");
    } finally {
      pending.current = null;
      setBusy("");
    }
  }

  return (
    <section className={"panel " + styles.tools} aria-label="Dossier options" aria-busy={switching || !!busy}>
      <label className={styles.selection}>
        <span className="eyebrow muted">Debt scenario</span>
        <span className={styles.dropdown}>
          <select value={selected} disabled={switching || !!busy} onChange={(event) => select(event.target.value)}>
            {sandbox ? <option value="live">Live simulation</option> : <option value="baseline">Verified baseline</option>}
            {scenarios.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden />
        </span>
      </label>
      {switching ? <span role="status">Updating preview…</span> :
        !scenarios.length && <Link href="/debt">Save a scenario in Debt Lab <ArrowUpRight size={13} /></Link>}
      <div className={styles.buttons}>
        <button type="button" className="btn" onClick={() => download("excel")} disabled={switching || !!busy}>
          <FileSpreadsheet size={15} />{busy === "excel" ? "Preparing…" : "Export Excel"}
        </button>
        <button type="button" className="btn primary" onClick={() => download("pdf")} disabled={switching || !!busy}>
          <FileText size={15} />{busy === "pdf" ? "Preparing…" : "Download PDF"}
        </button>
      </div>
      {error && <p role="alert">{error} <button onClick={() => start(() => { setError(""); router.refresh(); })}>Refresh</button></p>}
    </section>
  );
}
