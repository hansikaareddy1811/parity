"use client";

import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { classifyPage, reconstructRows, type PageReading, type TextItem } from "./document-reading";

export type { PDFDocumentProxy } from "pdfjs-dist";
const assets = "/pdfjs/";

// The library touches DOM globals on load. Import it only from an event or effect in the browser.
async function library() {
  if (typeof window === "undefined") throw new Error("PDF pages render in the browser only.");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
  return pdfjs;
}

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await library();
  return pdfjs.getDocument({
    data, cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/",
    wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/", verbosity: 0,
  }).promise;
}

export const closePdf = (pdf: PDFDocumentProxy) => pdf.loadingTask.destroy().catch(() => {});

async function positionedText(page: PDFPageProxy) {
  const { items } = await page.getTextContent();
  return reconstructRows(items.flatMap((item): TextItem[] => "str" in item
    ? [{ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height }] : []));
}

type Matrix = [number, number, number, number, number, number];
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Measure how much of a page is painted by images, and how many shapes it draws. */
async function measure(page: PDFPageProxy) {
  const { OPS } = await library();
  const { fnArray, argsArray } = await page.getOperatorList();
  const [left, bottom, right, top] = page.view as [number, number, number, number];
  const images = new Set<number>([
    OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup,
  ]);
  const stack: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  let area = 0;
  let pathCount = 0;
  fnArray.forEach((op, index) => {
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push(matrix);
    if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (op === OPS.transform) matrix = multiply(matrix, argsArray[index] as Matrix);
    else if (op === OPS.paintFormXObjectBegin && argsArray[index]?.[0]) matrix = multiply(matrix, argsArray[index][0] as Matrix);
    else if (images.has(op)) area += Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]);
    else if (op === OPS.constructPath) pathCount++;
  });
  return { pathCount, imageCoverage: Math.min(1, area / Math.max(1, (right - left) * (top - bottom))) };
}

export type Recovery = { pageCount: number; pages: PageReading[]; scanned: number[] };

/** Stage 2. Read the pages unpdf could not, and separate scans from pages that are simply blank. */
export async function recoverPages(pdf: PDFDocumentProxy, wanted: number[] | null, progress: (done: number, total: number) => void): Promise<Recovery> {
  const numbers = wanted ?? Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const pages: PageReading[] = [];
  const scanned: number[] = [];
  for (const [index, number] of numbers.entries()) {
    progress(index + 1, numbers.length);
    const page = await pdf.getPage(number);
    const text = await positionedText(page);
    if (classifyPage({ text, ...await measure(page) }) === "scanned") scanned.push(number);
    if (text.trim()) pages.push({ page: number, method: "pdfjs", text: text.slice(0, 60_000) });
    page.cleanup();
  }
  return { pageCount: pdf.numPages, pages, scanned };
}

const longestEdge = 2000;
const largestImage = 3_000_000;

/** Stage 3. Render one page as a compact grayscale PNG that stays under the upload limit. */
export async function renderPng(pdf: PDFDocumentProxy, number: number): Promise<Blob> {
  const page = await pdf.getPage(number);
  const size = page.getViewport({ scale: 1 });
  const canvas = document.createElement("canvas");
  try {
    for (let edge = longestEdge; edge >= 900; edge *= 0.75) {
      const viewport = page.getViewport({ scale: edge / Math.max(size.width, size.height) });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: "#FFFFFF" }).promise;
      const context = canvas.getContext("2d")!;
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const { data } = image;
      // Sixteen gray levels keep the digits legible and remove the scanner noise that bloats a PNG.
      for (let i = 0; i < data.length; i += 4) {
        const gray = Math.round((data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114) / 17) * 17;
        data[i] = data[i + 1] = data[i + 2] = gray;
      }
      context.putImageData(image, 0, 0);
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/png"));
      if (!blob) throw new Error("This browser could not render the page.");
      if (blob.size <= largestImage) return blob;
    }
    throw new Error("Page " + number + " is too detailed to send. Enter its figures manually.");
  } finally {
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}
