import { z } from "zod";

/** Pages sent to a vision model in one import. Annual reports need a page range. */
export const visualLimit = 12;
export const pageLimit = 500;

export type PageMethod = "digital" | "pdfjs" | "ocr" | "unread";
export const methodLabels: Record<PageMethod, string> = {
  digital: "Digital Text", pdfjs: "PDF.js Fallback", ocr: "Visual OCR", unread: "Not read",
};

export type PageQuality = "good" | "scattered" | "sparse" | "garbled" | "empty";
const rank: Record<PageQuality, number> = { empty: 0, garbled: 1, sparse: 2, scattered: 3, good: 4 };
const statementTitle = /\b(?:balance sheet|(?:statement of )?profit (?:and|&) loss|income statement|cash flow statement|statement of cash flows?|statement of assets and liabilities)\b/i;
const amount = /(?:^|[\s(₹|])[-−–(]?\d[\d,]*(?:\.\d+)?\)?(?=$|[\s)|])/g;

/** Score the text recovered from one page before trusting it. */
export function assessPage(text: string): PageQuality {
  const compact = text.replace(/\s/g, "");
  if (!compact) return "empty";
  // Fonts without a Unicode map yield private-use, replacement, control or "(cid:12)" text.
  const broken = (compact.match(/[\uFFFD\uE000-\uF8FF\u0000-\u001F\u007F-\u009F]/g)?.length ?? 0)
    + (compact.match(/\(cid:\d+\)/g)?.join("").length ?? 0);
  if (broken / compact.length > 0.08) return "garbled";
  if (compact.length >= 40 && (compact.match(/[\p{L}\p{N}]/gu)?.length ?? 0) / compact.length < 0.45) return "garbled";
  // A shifted encoding yields ordinary letters, as in "5HYHQXH" for Revenue, but far fewer vowels than English.
  const letters = compact.replace(/[^a-z]/gi, "");
  if (letters.length >= 40 && letters.replace(/[^aeiou]/gi, "").length / letters.length < 0.24) return "garbled";
  const lines = text.split(/\r?\n/);
  const figures = lines.flatMap(line => line.match(amount) ?? []).length;
  // A statement heading without its table usually means the table is an image.
  if (compact.length < 50 || statementTitle.test(text) && compact.length < 700 && figures < 6) return "sparse";
  // Columns extracted one after another leave amounts on lines with no label.
  const numeric = lines.filter(line => (line.match(amount) ?? []).length > 0);
  const orphaned = numeric.filter(line => !/\p{L}{2,}/u.test(line));
  return numeric.length >= 8 && orphaned.length / numeric.length > 0.6 ? "scattered" : "good";
}

export const weakPages = (pages: string[], only?: number[]) => pages.flatMap((text, index) =>
  assessPage(text) === "good" || only && !only.includes(index + 1) ? [] : [index + 1]);

export type PageLook = { text: string; imageCoverage: number; pathCount: number };
/** Decide how a page the first parser could not read should be handled. */
export function classifyPage({ text, imageCoverage, pathCount }: PageLook): "text" | "scanned" | "blank" {
  const quality = assessPage(text);
  if (quality === "garbled") return "scanned";
  // Outlined text has no characters or images, only a large number of shapes.
  if (quality === "empty") return imageCoverage >= 0.05 || pathCount > 60 ? "scanned" : "blank";
  return quality === "sparse" && imageCoverage >= 0.2 ? "scanned" : "text";
}

const pageReading = z.strictObject({
  page: z.int().min(1).max(pageLimit),
  method: z.enum(["pdfjs", "ocr"]),
  text: z.string().max(60_000),
});
export const readingInput = z.strictObject({
  pageCount: z.int().min(1).max(pageLimit),
  pages: z.array(pageReading).max(pageLimit),
  only: z.array(z.int().min(1).max(pageLimit)).min(1).max(pageLimit).optional(),
}).refine(({ pages, pageCount, only }) => new Set(pages.map(row => row.page)).size === pages.length
  && pages.every(row => row.page <= pageCount) && (only ?? []).every(page => page <= pageCount));
export type Reading = z.infer<typeof readingInput>;
export type PageReading = Reading["pages"][number];

export type PageEvidence = {
  pages: string[];
  unreadablePages: number[];
  methods?: PageMethod[];
  only?: number[];
};

/**
 * Combine the stages page by page. The server's own text stands wherever it is usable.
 * A visual reading replaces it because a person asked for that page to be read as an image.
 */
export function mergeReadings(first: string[] | null, reading?: Reading): PageEvidence {
  const count = first?.length ?? reading?.pageCount ?? 0;
  const pages: string[] = [];
  const methods: PageMethod[] = [];
  for (let page = 1; page <= count; page++) {
    const digital = first?.[page - 1] ?? "";
    const other = reading?.pages.find(row => row.page === page);
    const use = other && other.text.trim() && (other.method === "ocr" || improves(other.text, digital)) ? other : null;
    pages.push(use ? use.text : digital);
    methods.push(use ? use.method : digital.trim() ? "digital" : "unread");
  }
  return {
    pages, methods,
    unreadablePages: methods.flatMap((method, index) =>
      method === "unread" && (reading?.only?.includes(index + 1) ?? true) ? [index + 1] : []),
    ...(reading?.only ? { only: reading.only } : {}),
  };
}

function improves(fallback: string, digital: string) {
  const [before, after] = [rank[assessPage(digital)], rank[assessPage(fallback)]];
  const size = (text: string) => text.replace(/\s/g, "").length;
  return before < rank.good && (after > before || after === before && size(fallback) > size(digital));
}

/** Parse "84-92, 101". Returns null when any part is not a page in the document. */
export function parsePageRange(text: string, pageCount: number = pageLimit): number[] | null {
  const pages = new Set<number>();
  for (const part of text.split(/[,;]/).map(item => item.trim()).filter(Boolean)) {
    const match = /^(\d{1,3})(?:\s*(?:-|–|to)\s*(\d{1,3}))?$/i.exec(part);
    const from = Number(match?.[1]);
    const to = Number(match?.[2] ?? match?.[1]);
    if (!match || from < 1 || to < from || to > pageCount) return null;
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

export function formatPages(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const page of [...pages].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([from, to]) => from === to ? String(from) : from + "–" + to).join(", ");
}

export type VisualRoute = "none" | "switch_model" | "select_pages" | "read";
/** Next step for pages that only a vision model can read. */
export function routeVisual(scanned: number[], vision: boolean): VisualRoute {
  if (!scanned.length) return "none";
  if (!vision) return "switch_model";
  return scanned.length > visualLimit ? "select_pages" : "read";
}

export type TextItem = { str: string; x: number; y: number; width: number; height: number };
/** Rebuild table rows from positioned text, whatever order the file drew them in. */
export function reconstructRows(items: TextItem[]): string {
  const visible = items.filter(item => item.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; height: number; items: TextItem[] }[] = [];
  for (const item of visible) {
    const row = rows.at(-1);
    const height = item.height || 8;
    if (row && Math.abs(row.y - item.y) <= Math.max(2, Math.min(row.height, height) * 0.5)) row.items.push(item);
    else rows.push({ y: item.y, height, items: [item] });
  }
  return rows.map(row => {
    let line = "";
    let edge = 0;
    for (const item of row.items.sort((a, b) => a.x - b.x)) {
      const gap = item.x - edge;
      const size = item.height || 8;
      if (line) line += gap > size * 0.9 ? "   " : gap > size * 0.12 || /^\s|\s$/.test(item.str) ? " " : "";
      line += item.str.trim();
      edge = item.x + item.width;
    }
    return line;
  }).join("\n");
}

/** Pages that carry a statement, for reports too long to map in full. */
export function statementPages(pages: string[]) {
  return pages.flatMap((text, index) =>
    statementTitle.test(text.slice(0, 1200)) && (text.match(amount)?.length ?? 0) >= 12 ? [index + 1] : []);
}
