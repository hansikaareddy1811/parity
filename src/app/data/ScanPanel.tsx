"use client";

import { useState } from "react";
import { ScanText } from "lucide-react";
import { ByokModal } from "@/components/pilot/ByokModal";
import { openRouterVision, readByok, saveByok, visionProviders } from "@/lib/byok";
import { formatPages, parsePageRange, routeVisual, visualLimit, type PageReading } from "@/lib/document-reading";
import styles from "./data.module.css";

export type Scan = {
  pageCount: number; pages: PageReading[]; scanned: number[]; read: PageReading[]; only?: number[]; forced?: boolean;
};
type ActiveAI = { userId?: string; provider: string; model: string; label: string; vision: boolean };

/** Explain which pages have no text and offer every way forward. Nothing is sent until a button is pressed. */
export function ScanPanel({ scan, ai, busy, manual, onRead, onSkip, onManual }: {
  scan: Scan; ai: ActiveAI; busy: string; manual: boolean;
  onRead: (pages: number[]) => void; onSkip: () => void; onManual: () => void;
}) {
  const { scanned, pageCount, read, forced } = scan;
  const [selection, setSelection] = useState(() => formatPages(scanned.slice(0, visualLimit)));
  const route = routeVisual(scanned, ai.vision);
  const pages = parsePageRange(selection, pageCount);
  const count = pages?.length ?? 0;
  const valid = count > 0 && count <= visualLimit;
  const label = (scanned.length === 1 ? "Page " : "Pages ") + formatPages(scanned);
  function useOpenRouterVision() {
    const saved = readByok(ai.userId);
    if (saved) saveByok({ ...saved, model: openRouterVision }, ai.userId);
  }
  return <div className={styles.scan} role="region" aria-label="Scanned pages">
    <div className={styles.gapTitle}><ScanText size={16} aria-hidden />
      <strong>{forced ? "Visual OCR" : scanned.length + (scanned.length === 1 ? " scanned page found" : " scanned pages found")}</strong></div>
    <p>{forced ? label + " will be read as images."
      : label + (scanned.length === 1 ? " is an image or uses" : " are images or use") + " a font that cannot be decoded, so there is no text to map."}</p>
    {route === "switch_model" ? <>
      <p role="alert"><b>{ai.provider === "local" ? "No AI key is configured." : ai.label + " · " + ai.model + " reads text only."}</b> Switch
        to a vision model to read {scanned.length === 1 ? "this page" : "these pages"}, or enter the figures beside the document.</p>
      <div className={styles.inline}>
        {ai.provider === "openrouter" && readByok(ai.userId) &&
          <button type="button" className="btn primary" disabled={!!busy} onClick={useOpenRouterVision}>Use Gemini on OpenRouter</button>}
        {visionProviders.map(provider => <ByokModal key={provider} placement="data" switchTo={provider} />)}
      </div>
    </> : <div className={styles.inline}>
      <label>Pages to read <input value={selection} maxLength={120} disabled={!!busy} onChange={e => setSelection(e.target.value)}
        aria-invalid={!valid} aria-describedby="scan-limit" /></label>
      <span id="scan-limit" className={valid ? "muted" : "bad"}>{!pages ? "Enter pages from 1 to " + pageCount + "."
        : count > visualLimit ? count + " pages chosen. Read up to " + visualLimit + " per import."
          : count + " of up to " + visualLimit + " pages per import"}</span>
      <button type="button" className="btn primary" disabled={!valid || !!busy} onClick={() => pages && onRead(pages)}>
        {busy || (read.length ? "Resume with " : "Read with ") + ai.label}</button>
    </div>}
    {route === "select_pages" && <p className="muted">This document has more scanned pages than one import can read. Enter the pages that carry the balance sheet, profit and loss, and cash flow statement.</p>}
    <div className={styles.inline}>
      {!forced && pageCount > scanned.length && <button type="button" className="btn" disabled={!!busy} onClick={onSkip}>Continue without {scanned.length === 1 ? "it" : "them"}</button>}
      {manual && <button type="button" className="btn" disabled={!!busy} onClick={onManual}>Enter figures manually</button>}
    </div>
  </div>;
}
