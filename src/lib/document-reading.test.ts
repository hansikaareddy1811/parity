import { describe, expect, it } from "vitest";
import { isVisionModel } from "./byok";
import {
  assessPage, classifyPage, formatPages, mergeReadings, parsePageRange, readingInput, reconstructRows, routeVisual,
  statementPages, visualLimit, weakPages, type Reading,
} from "./document-reading";

const statement = ["Consolidated Balance Sheet as at March 31, 2025 (₹ in lakhs)", "Particulars Note FY25 FY24",
  "Total assets 12,500.00 11,200.00", "Inventories 6 1,250.00 1,100.00", "Trade receivables 7 2,300.00 2,050.00",
  "Trade payables 12 1,900.00 1,750.00"].join("\n");

describe("Stage 1 quality", () => {
  it("accepts a readable statement page", () => expect(assessPage(statement)).toBe("good"));
  it.each([
    ["empty", " \n "],
    ["sparse", "Page 42"],
    ["sparse", "Consolidated Balance Sheet as at March 31, 2025 (All amounts in ₹ lakhs unless otherwise stated)"],
    ["garbled", "(cid:12)(cid:44)(cid:9)(cid:31)(cid:7) (cid:12)(cid:44)(cid:9)"],
    ["garbled", "\uE012\uE013\uE014\uE015 \uE016\uE017 \uFFFD\uFFFD total \uE018\uE019"],
    ["garbled", "5HYHQXH IURP RSHUDWLRQV WRWDO FXUUHQW DVVHWV WUDGH SDBDEOHV QHW ZRUWK FDSLWDO ZRUN SURJUHVV WRWDO"],
    ["scattered", "Particulars and notes to the accounts for the group\n" + Array.from({ length: 10 }, (_, i) => (i + 1) + ",250.00").join("\n")],
  ])("reports %s text", (quality, text) => expect(assessPage(text)).toBe(quality));

  it("lists only the weak pages inside a chosen range", () => {
    expect(weakPages([statement, "", statement, "Page 4"])).toEqual([2, 4]);
    expect(weakPages([statement, "", statement, "Page 4"], [1, 4])).toEqual([4]);
  });
});

describe("Scanned-page detection", () => {
  it.each([
    ["scanned", "a full-page scan", { text: "", imageCoverage: 0.98, pathCount: 0 }],
    ["scanned", "a heading above an image of the table", { text: "Consolidated Balance Sheet as at March 31, 2025", imageCoverage: 0.6, pathCount: 2 }],
    ["scanned", "text drawn as outlines", { text: "", imageCoverage: 0, pathCount: 900 }],
    ["scanned", "a font that cannot be decoded", { text: "(cid:12)(cid:44)(cid:9)(cid:31)", imageCoverage: 0, pathCount: 0 }],
    ["blank", "an empty page", { text: "", imageCoverage: 0, pathCount: 1 }],
    ["text", "a short page of real text", { text: "Operating cash flow 220.00", imageCoverage: 0, pathCount: 0 }],
    ["text", "a readable page with a photograph", { text: statement, imageCoverage: 0.5, pathCount: 0 }],
  ] as const)("finds %s for %s", (result, _, look) => expect(classifyPage(look)).toBe(result));
});

describe("Fallback routing", () => {
  const reading = (pages: Reading["pages"], only?: number[]): Reading => ({ pageCount: 3, pages, ...(only ? { only } : {}) });

  it("moves each page through unpdf, PDF.js and Visual OCR as needed", () => {
    const merged = mergeReadings([statement, "(cid:12)(cid:44)(cid:9)(cid:31)", ""], reading([
      { page: 2, method: "pdfjs", text: statement }, { page: 3, method: "ocr", text: "Net profit 12.50" },
    ]));
    expect(merged.methods).toEqual(["digital", "pdfjs", "ocr"]);
    expect(merged.unreadablePages).toEqual([]);
    expect(merged.pages[2]).toBe("Net profit 12.50");
  });

  it("never lets a browser reading replace text the server could read itself", () => {
    const merged = mergeReadings([statement, statement, "Page 3"], reading([
      { page: 1, method: "pdfjs", text: statement.replace("12,500.00", "99,999.00") }, { page: 3, method: "pdfjs", text: "Page" },
    ]));
    expect(merged.methods).toEqual(["digital", "digital", "digital"]);
    expect(merged.pages[0]).toBe(statement);
  });

  it("uses the browser reading alone when unpdf rejects the file, and reports what is still unread", () => {
    const merged = mergeReadings(null, reading([{ page: 1, method: "pdfjs", text: statement }]));
    expect([merged.methods, merged.unreadablePages]).toEqual([["pdfjs", "unread", "unread"], [2, 3]]);
    expect(mergeReadings([statement, "", ""], reading([], [1, 2])).unreadablePages).toEqual([2]);
  });

  it("asks for a vision model, a page range or permission, in that order", () => {
    const many = Array.from({ length: visualLimit + 1 }, (_, index) => index + 1);
    expect([routeVisual([], false), routeVisual([4], false), routeVisual(many, true), routeVisual([4], true)])
      .toEqual(["none", "switch_model", "select_pages", "read"]);
  });

  it("knows which models can see", () => {
    for (const [provider, model] of [["gemini", "gemini-2.5-flash"], ["openai", "gpt-4o-mini"], ["openrouter", "google/gemini-2.5-flash"],
      ["openrouter", "openai/gpt-4o-mini"], ["openrouter", "qwen/qwen2.5-vl-72b-instruct:free"], ["groq", "meta-llama/llama-4-scout-17b-16e-instruct"]]) {
      expect(isVisionModel(provider!, model!), model).toBe(true);
    }
    for (const [provider, model] of [["groq", "llama-3.3-70b-versatile"], ["openrouter", "meta-llama/llama-3.3-70b-instruct:free"],
      ["openai", "gpt-3.5-turbo"], ["openai", "o3-mini"], ["gemini", "gemini-embedding-001"], ["local", ""], ["constructor", "x"]]) {
      expect(isVisionModel(provider!, model!), model).toBe(false);
    }
  });

  it("rejects malformed browser readings", () => {
    const page = { page: 1, method: "ocr", text: "x" };
    expect(readingInput.safeParse({ pageCount: 2, pages: [page] }).success).toBe(true);
    for (const bad of [{ pageCount: 2, pages: [page, page] }, { pageCount: 1, pages: [{ ...page, page: 2 }] },
      { pageCount: 1, pages: [{ ...page, method: "digital" }] }, { pageCount: 1, pages: [], only: [2] }]) {
      expect(readingInput.safeParse(bad).success).toBe(false);
    }
  });
});

it("rebuilds table rows from items drawn column by column", () => {
  const item = (str: string, x: number, y: number, width = str.length * 5) => ({ str, x, y, width, height: 10 });
  expect(reconstructRows([
    item("Revenue from", 40, 700), item("operations", 103, 700.4), item("Finance costs", 40, 680),
    item("1,234.50", 300, 700), item("88.10", 315, 680), item("1,100.20", 400, 701), item("79.40", 415, 680),
  ])).toBe("Revenue from operations   1,234.50   1,100.20\nFinance costs   88.10   79.40");
});

it("parses and prints page ranges", () => {
  expect(parsePageRange("84-86, 101; 90", 120)).toEqual([84, 85, 86, 90, 101]);
  expect(formatPages([101, 84, 85, 86])).toBe("84–86, 101");
  expect(parsePageRange(formatPages([3, 4, 5, 9]), 9)).toEqual([3, 4, 5, 9]);
  for (const bad of ["", "0", "5-3", "1-121", "abc", "1.5"]) expect(parsePageRange(bad, 120), bad).toBeNull();
});

it("finds statement pages in a long report without stopping at the contents page", () => {
  const rows = Array.from({ length: 8 }, (_, i) => "Line item " + i + "00.50 200.75").join("\n");
  expect(statementPages(["Contents\nBalance Sheet 84\nCash Flow Statement 88", "Balance Sheet\n" + rows, rows])).toEqual([2]);
});
