import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";
import { readPages, readPdf } from "@/ai/pdf";
import { assessPage, classifyPage, parsePageRange, routeVisual, visualLimit, weakPages } from "@/lib/document-reading";
import { recoverPages } from "@/lib/pdf-browser";
import { lakhReport, printPage, renderReport } from "./setup/reports";

// The recovery stage checks for a browser before it loads PDF.js, and then points the worker at a public address.
const worker = pathToFileURL("node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs").href;
async function recover(file: Uint8Array, wanted: number[] | null) {
  GlobalWorkerOptions.workerSrc = worker;
  const pdf = await getDocument({ data: Uint8Array.from(file), verbosity: 0 }).promise;
  vi.stubGlobal("window", {});
  try {
    return await recoverPages(pdf, wanted, () => {});
  } finally {
    vi.unstubAllGlobals();
    await pdf.loadingTask.destroy();
  }
}
const statement = printPage(lakhReport[1]!);
const text = statement.join("\n");

describe("choosing a reader for each page", () => {
  it.each([
    ["a digital statement", text, "good"],
    ["an empty scan", "", "empty"],
    ["a heading whose table is an image", "Consolidated Balance Sheet as at March 31, 2025", "sparse"],
    ["a font without a character map", "(cid:12)(cid:44)(cid:91)(cid:7)(cid:18)", "garbled"],
    ["a shifted encoding", "5HYHQXH IURP RSHUDWLRQV &RVW RI JRRGV VROG )LQDQFH FRVWV 3URILW IRU WKH \\HDU", "garbled"],
    ["columns read one after another", ["Inventories", "Trade receivables", ...Array.from({ length: 9 }, (_, i) => i + ",250.00")].join("\n"), "scattered"],
  ])("grades %s", (_, page, quality) => {
    expect(assessPage(page)).toBe(quality);
  });

  it("sends only the weak pages of a mixed report to PDF.js, and only the scan among them to a vision model", async () => {
    const file = await renderReport([statement, [], printPage(lakhReport[2]!)]);
    const first = await readPages(file);
    expect(weakPages(first)).toEqual([2]);
    // Page 2 has no text and no picture, so it is blank. No paid reading is requested for it.
    const recovery = await recover(file, weakPages(first));
    expect(recovery).toMatchObject({ pageCount: 3, scanned: [] });
    expect(routeVisual(recovery.scanned, true)).toBe("none");
    expect(classifyPage({ text: "", imageCoverage: 0.9, pathCount: 0 })).toBe("scanned");
    expect(classifyPage({ text: "Balance Sheet", imageCoverage: 0.6, pathCount: 2 })).toBe("scanned");
  });

  it("recovers table rows with PDF.js when a digital page is positioned column by column", async () => {
    const rows = lakhReport[1]!.rows;
    const column = (values: string[], left: number) => createElement(Text, { key: left, style: { position: "absolute", left, top: 40, fontSize: 9 } }, values.join("\n"));
    const file = await renderToBuffer(createElement(Document, {}, createElement(Page, { size: "A4" },
      column(rows.map(row => row.label), 40), column(rows.map(row => row.cells[0]!), 300), column(rows.map(row => row.cells[1]!), 420))));
    const { pages: [page] } = await recover(file, null);
    for (const { label, cells } of rows) expect(page!.text).toMatch(new RegExp(label + "\\s+" + cells[0] + "\\s+" + cells[1]!.replace(/[()]/g, "\\$&")));
    expect(assessPage(page!.text)).toBe("good");
  });
});

describe("the visual reading gate", () => {
  it("needs scanned pages, a vision model and a bounded page count", () => {
    const many = Array.from({ length: visualLimit + 1 }, (_, i) => i + 1);
    expect(routeVisual([], true)).toBe("none");
    expect(routeVisual([4], false)).toBe("switch_model");
    expect(routeVisual(many, true)).toBe("select_pages");
    expect(routeVisual(many.slice(1), true)).toBe("read");
    expect(parsePageRange("84-86, 101", 120)).toEqual([84, 85, 86, 101]);
    expect(parsePageRange("84-130", 120)).toBeNull();
  });

  it("keeps usable digital text, fills gaps from the best other reading and names what no reader could read", async () => {
    const file = await renderReport([statement, [], []]);
    const evidence = await readPdf(file, { pageCount: 3, pages: [{ page: 1, method: "pdfjs", text: "worse" }, { page: 2, method: "ocr", text }] });
    expect(evidence.methods).toEqual(["digital", "ocr", "unread"]);
    expect(evidence.pages[0]).toContain("1,30,000.00");
    expect(evidence.unreadablePages).toEqual([3]);
    const damaged = new TextEncoder().encode("%PDF-1.7 truncated");
    await expect(readPdf(damaged)).rejects.toThrow();
    expect((await readPdf(damaged, { pageCount: 1, pages: [{ page: 1, method: "pdfjs", text }] })).methods).toEqual(["pdfjs"]);
  });
});
