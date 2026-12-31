"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { methodLabels, type PageMethod } from "@/lib/document-reading";
import { closePdf, openPdf, type PDFDocumentProxy } from "@/lib/pdf-browser";
import styles from "./review.module.css";

export default function DocumentViewer({ documentId, fileName, methods, page, onPage }: {
  documentId: string; fileName: string; methods: PageMethod[]; page: number; onPage: (page: number) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [width, setWidth] = useState(0);
  const [drawn, setDrawn] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const count = pdf?.numPages ?? methods.length;
  const current = Math.min(Math.max(1, page), Math.max(1, count));

  useEffect(() => {
    const controller = new AbortController();
    let opened: PDFDocumentProxy | undefined;
    (async () => {
      const response = await fetch("/api/documents/" + documentId, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Document unavailable");
      const document = await openPdf(await response.arrayBuffer());
      if (controller.signal.aborted) return void closePdf(document);
      opened = document;
      setPdf(document);
    })().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (opened) void closePdf(opened);
    };
  }, [documentId, attempt]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !width || !target) return;
    let stop = () => {};
    let stopped = false;
    (async () => {
      const sheet = await pdf.getPage(current);
      if (stopped) return;
      const shown = width * (zoomed ? 2 : 1);
      const density = Math.min(window.devicePixelRatio || 1, 3200 / shown, 2);
      const viewport = sheet.getViewport({ scale: shown / sheet.getViewport({ scale: 1 }).width * density });
      target.width = Math.round(viewport.width);
      target.height = Math.round(viewport.height);
      target.style.width = shown + "px";
      const task = sheet.render({ canvas: target, viewport });
      stop = () => task.cancel();
      await task.promise;
      if (!stopped) setDrawn(current);
    })().catch(error => { if (!stopped && error?.name !== "RenderingCancelledException") setFailed(true); });
    return () => { stopped = true; stop(); };
  }, [pdf, width, current, zoomed]);

  function jump(value: string) {
    const next = Number(value);
    if (Number.isInteger(next) && next >= 1 && next <= count) onPage(next);
  }
  const method = methods[current - 1] ?? "digital";
  return <section className={styles.viewer} aria-label={"Document " + fileName}>
    <div className={styles.bar}>
      <button type="button" className="btn" disabled={current <= 1} onClick={() => onPage(current - 1)}><ChevronLeft size={14} aria-hidden />Prev</button>
      <label className="mono">Page <input key={current} aria-label="Go to page" inputMode="numeric" defaultValue={current}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); jump(e.currentTarget.value); } }}
        onBlur={e => jump(e.currentTarget.value)} /> / {count || "—"}</label>
      <button type="button" className="btn" disabled={current >= count} onClick={() => onPage(current + 1)}>Next<ChevronRight size={14} aria-hidden /></button>
      <span className={styles.method} data-method={method}>{methodLabels[method]}</span>
      <button type="button" className="icon-button" aria-label={zoomed ? "Fit page to width" : "Enlarge page"} onClick={() => setZoomed(!zoomed)}>
        {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}</button>
    </div>
    <div className={styles.sheet} ref={frame} tabIndex={0} role="group" aria-label={"Page " + current + " of " + fileName}>
      {failed ? <div className={styles.unavailable} role="alert">
        <p>The original page could not be displayed. The extracted text and figures are still available.</p>
        <button type="button" className="btn" onClick={() => { setFailed(false); setPdf(null); setAttempt(attempt + 1); }}>Retry</button>
      </div> : <>
        {!drawn && <p className={styles.unavailable} role="status">Loading document…</p>}
        <canvas ref={canvas} data-page={drawn || undefined} role="img" aria-label={"Rendered page " + current} />
      </>}
    </div>
  </section>;
}
