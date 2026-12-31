import { Readable } from "node:stream";
import { inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { z } from "zod";
import { covenantFields, parseLimit } from "@/lib/covenants";
import type { DraftRecord, Extraction } from "@/lib/drafts";

/** Safe messages for the upload UI. Parser exceptions can contain actual cell text. */
export class ParseError extends Error {}

type Ledger = "loan" | "project";
type Field = "text" | "money" | "rate" | "score" | "boolean" | "date" | "status" | "ratio";
type Column = [key: string, heading: string, type: Field, width: number];

// The very same columns drive the blank template and its import contract.
export const columns: Record<Ledger, Column[]> = {
  loan: [
    ["lenderName", "Lender name", "text", 32],
    ["principalOutstanding", "Principal outstanding (INR crore)", "money", 26],
    ["interestRatePct", "Interest rate (%)", "rate", 22],
    ["isSecured", "Secured (yes/no)", "boolean", 21],
    ["monthlyRepayment", "Monthly repayment (INR crore)", "money", 25],
    ["maturityDate", "Maturity date (YYYY-MM-DD)", "date", 22],
    ["collateralDesc", "Collateral description", "text", 38],
    // Older ledgers without these columns still import. A blank cell means no covenant.
    ["minDscr", "Minimum DSCR (optional)", "ratio", 20],
    ["maxDebtToEquity", "Maximum debt to equity (optional)", "ratio", 22],
    ["minCurrentRatio", "Minimum current ratio (optional)", "ratio", 22],
    ["minInterestCoverage", "Minimum interest coverage (optional)", "ratio", 24],
  ],
  project: [
    ["name", "Project name", "text", 32],
    ["initialInvestment", "Initial investment (INR crore)", "money", 23],
    ["additionalCapital", "Additional capital (INR crore)", "money", 23],
    ["annualRevenue", "Annual revenue (INR crore)", "money", 22],
    ["operatingCosts", "Operating costs (INR crore)", "money", 22],
    ["remainingCapex", "Remaining capex (INR crore)", "money", 23],
    ["expectedReturnPct", "Expected return (%)", "rate", 20],
    ["actualReturnPct", "Actual return (%)", "rate", 20],
    ["liquidationValue", "Liquidation value (INR crore)", "money", 22],
    ["riskScore", "Risk score (1-10)", "score", 19],
    ["strategicImportance", "Strategic importance (1-10)", "score", 23],
    ["status", "Status", "status", 22],
  ],
};

const validations: Partial<Record<Field, ExcelJS.DataValidation>> = {
  boolean: { type: "list", formulae: ['"yes,no"'], error: "Choose yes or no." },
  status: { type: "list", formulae: ['"ongoing,completed,discontinued"'], error: "Choose a project status." },
  score: { type: "whole", operator: "between", formulae: [1, 10], error: "Enter an integer from 1 to 10." },
  rate: { type: "decimal", operator: "between", formulae: [-999999.9999, 999999.9999],
    showInputMessage: true, prompt: "For a rate of 8.5%, enter 8.5.", error: "Enter a numeric percentage." },
  ratio: { type: "decimal", operator: "between", formulae: [0.0001, 9999.9999],
    showInputMessage: true, prompt: "For a covenant of 1.25x, enter 1.25. Leave blank if there is none.", error: "Enter a multiple such as 1.25." },
};

export async function ledgerTemplate(kind: Ledger) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Helios";
  const sheet = workbook.addWorksheet(kind === "loan" ? "Loan Ledger" : "Project Ledger", {
    views: [{ state: "frozen", xSplit: 1, ySplit: 1, activeCell: "A2" }],
  });
  sheet.columns = columns[kind].map(([key, header, type, width]) => ({
    key, header, width, style: {
      numFmt: type === "money" ? "#,##0.00" : type === "date" ? "yyyy-mm-dd" : "General",
      font: { name: "Calibri", size: 11, color: { argb: "FF111214" } },
    },
  }));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  // A range rule keeps row 2 available to writers that append after the last row.
  const { dataValidations } = sheet as ExcelJS.Worksheet & {
    dataValidations: { add(range: string, rule: ExcelJS.DataValidation): void };
  };
  const header = sheet.getRow(1);
  header.height = 38;
  header.eachCell((cell, index) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F4EF" } };
    cell.font = { ...cell.font, bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: "FF111214" } } };
    const rule = validations[columns[kind][index - 1]![2]];
    const column = sheet.getColumn(index).letter;
    if (rule) dataValidations.add(`${column}2:${column}501`, { ...rule, allowBlank: true, showErrorMessage: true });
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** The same contract as a header-only CSV for tools that do not read workbooks. */
export function ledgerCsv(kind: Ledger) {
  return new TextEncoder().encode("\uFEFF" + columns[kind].map(([, header]) => header).join(",") + "\r\n");
}

// No floating-point round trip. Accept only unambiguous Indian or western grouping.
export function parsePrinted(text: string, type: Field): string | null {
  const value = text.trim();
  if (!value || value.startsWith("=")) return null;
  if (type === "text") return value;
  if (type === "ratio") return parseLimit(value);
  if (type === "date") return z.iso.date().safeParse(value).data ?? null;
  if (type === "boolean") {
    if (/^(yes|true|secured|1)$/i.test(value)) return "true";
    if (/^(no|false|unsecured|0)$/i.test(value)) return "false";
    return null;
  }
  if (type === "status") return /^(ongoing|completed|discontinued)$/i.test(value) ? value.toLowerCase() : null;
  if (type === "score") return /^([1-9]|10)$/.test(value) ? value : null;
  const numeric = (type === "money" ? value.replace(/^(?:₹|INR)\s*/i, "") : value.replace(/\s*%$/, ""))
    .replace(/^−/, "-").replace(/^\(([\d,.]+)\)$/, "-$1");
  return /^-?(?:\d+|\d{1,3}(?:,\d{3})+|\d\d?(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(numeric)
    ? numeric.replaceAll(",", "") : null;
}

function normalized(name: string) {
  return name.toLowerCase().replace(/%/g, "pct").replace(/[\s_()-]/g, "");
}

function resolveHeaders(sheet: ExcelJS.Worksheet) {
  const headers = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, index) => {
    const key = normalized(cell.text);
    if (key && headers.has(key)) throw new ParseError("Remove duplicate column headers from the ledger.");
    if (key) headers.set(key, index);
  });
  const kind: Ledger = headers.has("lendername") ? "loan" : "project";
  const fields = columns[kind].map(([key, label, type]) => {
    const aliases = [key, label, label.replace(/ \(.*\)$/, "")].map(normalized);
    const matching = [...headers].filter(([name]) => aliases.includes(name));
    if (matching.length > 1) throw new ParseError("Each ledger field needs a single column.");
    const index = matching[0]?.[1];
    return { key, label, type, index };
  });
  if (!fields[0]?.index || fields.filter((field) => field.index).length < 2 ||
    fields.filter((field) => field.index).length !== headers.size) {
    throw new ParseError("Use the Loan Ledger or Project Ledger template headers in row 1. Enter amounts in INR crore.");
  }
  return { kind, fields, namedColumns: new Set(headers.values()) };
}

// Excel uses $ inside locale directives even for the rupee. Keep the currency
// part, ignore layout/color directives and flag incompatible units for review.
function incompatibleMoneyFormat(format: string) {
  const symbols = format.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, "$1 ")
    .replace(/\[[^\]]*\]|[_*].|["\\]/g, "")
    .replace(/\b(?:General|INR|Rs|crores?|cr)\b|₹/gi, "");
  return /[\p{L}\p{Sc}%]|[0#?],+(?![0#?,])/u.test(symbols);
}

function printedCell(cell: ExcelJS.Cell) {
  if (cell.value instanceof Date) return cell.value.toISOString().slice(0, 10);
  if (cell.type === ExcelJS.ValueType.Formula) return "=" + cell.formula;
  if (typeof cell.value === "number" && cell.numFmt?.includes("%")) {
    // Quoted and escaped percent signs are labels, not percentage operators.
    const sections = cell.numFmt.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]/g, "").split(";");
    const index = cell.value < 0 ? 1 : cell.value === 0 ? 2 : 0;
    if ((sections[index] ?? sections[0]!).includes("%")) {
      return new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 12 }).format(cell.value);
    }
  }
  return cell.text;
}

// ExcelJS expands ZIP entries in memory. Check the small, single-disk XLSX archive
// first, including actual inflate lengths since sizes in the directory are untrusted.
function checkArchive(file: Uint8Array) {
  const data = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  const invalid = new ParseError("Upload one standard, unencrypted XLSX ledger under 24 MB when expanded.");
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > data.length || end + 22 + data.readUInt16LE(end + 20) !== data.length ||
    data.readUInt32LE(end + 4) !== 0) throw invalid;
  const entries = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  let remaining = 24 * 1024 * 1024;
  if (entries > 128 || offset + data.readUInt32LE(end + 12) !== end) throw invalid;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) throw invalid;
    const method = data.readUInt16LE(offset + 10);
    const compressed = data.readUInt32LE(offset + 20);
    const expanded = data.readUInt32LE(offset + 24);
    const local = data.readUInt32LE(offset + 42);
    remaining -= expanded;
    if (remaining < 0 || (data.readUInt16LE(offset + 8) & 1) || local + 30 > offset ||
      data.readUInt32LE(local) !== 0x04034b50) throw invalid;
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    if (start + compressed > offset) throw invalid;
    const entry = data.subarray(start, start + compressed);
    if (method !== 8 && method !== 0) throw invalid;
    const decoded = method === 8 ? inflateRawSync(entry, { maxOutputLength: Math.max(1, expanded) }) : entry;
    if (decoded.length !== expanded) throw invalid;
    const nameLength = data.readUInt16LE(offset + 28);
    const name = data.toString("utf8", offset + 46, offset + 46 + nameLength);
    // ExcelJS discards backslash escapes when reading custom formats. Once
    // loaded, a literal \% is indistinguishable from the scaling operator.
    if (name === "xl/styles.xml" && decoded.includes("\\%")) {
      throw new ParseError('Use a quoted percent sign (0.0"%") or enter percentage points in General format.');
    }
    offset += 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw invalid;
}

export async function parseLedger(file: Uint8Array, format: "xlsx" | "csv"): Promise<Extraction> {
  const workbook = new ExcelJS.Workbook();
  if (format === "csv") {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(file);
    if (text.includes("\0") || text.split(/\r?\n/).some((line) => line.length > 8000)) {
      throw new ParseError("Use a UTF-8 CSV with one short ledger record per row.");
    }
    await workbook.csv.read(Readable.from([text]), { map: (value: string) => value, parserOptions: { maxRows: 503 } });
  } else {
    checkArchive(file);
    await workbook.xlsx.load(Uint8Array.from(file).buffer, { ignoreNodes: ["dataValidations", "drawing", "sheetViews"] });
  }
  const [sheet] = workbook.worksheets;
  if (!sheet || workbook.worksheets.length !== 1) throw new ParseError("Upload one ledger worksheet per file.");
  if (sheet.rowCount > 501 || sheet.columnCount > 32) throw new ParseError("Use up to 500 data rows per ledger.");
  const { kind, fields, namedColumns } = resolveHeaders(sheet);
  const records: DraftRecord[] = [];
  const evidence: unknown[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1 || !row.actualCellCount) return;
    if (row.cellCount > sheet.getRow(1).cellCount) throw new ParseError("Match every entry to its column header. Quote CSV amounts containing commas.");
    row.eachCell((cell, index) => {
      if (!namedColumns.has(index) && (cell.type === ExcelJS.ValueType.Formula || cell.text.trim())) {
        throw new ParseError("Give every populated ledger column a template header in row 1.");
      }
    });
    const record: DraftRecord = { kind, fields: {} };
    let populated = false;
    for (const { key, type, index, label } of fields) {
      // The review adds an absent covenant column as an optional blank.
      if (!index && covenantFields.includes(key)) continue;
      const cell = index ? row.getCell(index) : null;
      const header = index ? sheet.getRow(1).getCell(index).text : label;
      const location = !cell ? `Row ${number}, missing ${label}`
        : format === "csv" ? `CSV row ${number}, ${header}` : `${sheet.name}!${cell.address}`;
      const incompatible = type === "money" && typeof cell?.value === "number" && incompatibleMoneyFormat(cell.numFmt ?? "");
      const sourceExcerpt = !cell ? "" : incompatible ? cell.text + " [" + cell.numFmt + "]" : printedCell(cell);
      if (sourceExcerpt.length > 500) throw new ParseError("Keep each ledger cell to 500 characters or fewer.");
      if (sourceExcerpt.trim()) populated = true;
      const value = incompatible || cell?.type === ExcelJS.ValueType.Error || cell?.type === ExcelJS.ValueType.Formula
        ? null : parsePrinted(sourceExcerpt, type);
      record.fields[key] = { value, sourceExcerpt, location, confidence: value === null ? "low" : "high" };
      if (cell) evidence.push({
        location, header, printed: sourceExcerpt, type: cell.type,
        original: cell.value instanceof Date ? cell.value.toISOString() : cell.value,
        format: cell.numFmt ?? null,
      });
    }
    if (populated) records.push(record);
  });
  if (!records.length) throw new ParseError("The template is empty. Add ledger entries below the header and upload again.");
  // ExcelJS formula objects may contain optional properties set to undefined.
  return { records, evidence: JSON.parse(JSON.stringify(evidence)), raw: { is_verified: false, records } };
}
