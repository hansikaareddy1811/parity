import Decimal from "decimal.js";
import { fields, type DraftCell, type DraftRecord } from "./drafts";

export const rawUnits = ["Rupees", "Thousands", "Lakhs", "Millions", "Crores"] as const;
export type RawUnit = (typeof rawUnits)[number];
export type Scope = "consolidated" | "standalone";

/** Where a figure was printed, before any conversion. */
export type CellSource = {
  pageNumber: number;
  snippet: string;
  rawValue: string;
  rawUnit: RawUnit | null;
  confidence: DraftCell["confidence"];
};

const perCrore: Record<RawUnit, number> = {
  Rupees: 10_000_000, Thousands: 10_000, Lakhs: 100, Millions: 10, Crores: 1,
};
// Keep every printed digit until the final rounding to the ledger's two decimals.
const Exact = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const grouping = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d\d?(?:,\d\d)+,\d{3})(?:\.\d+)?$/;

/** Read a printed amount. Dashes, words and ambiguous grouping stay unavailable, never zero. */
export function parseAmount(text: string): string | null {
  const value = text.trim().replace(/[−–]/g, "-").replace(/₹|\bINR\b|\bRs\b\.?/gi, " ").replace(/\/-\s*$/, "").trim();
  if (/\d\s+\d/.test(value)) return null;
  const compact = value.replace(/\s+/g, "");
  const wrapped = /^\((.+)\)$/.exec(compact);
  const digits = wrapped ? wrapped[1]! : compact.replace(/^-/, "");
  if (!grouping.test(digits)) return null;
  return (wrapped || compact.startsWith("-") ? "-" : "") + digits.replaceAll(",", "");
}

export function convertToCrores(amount: string, unit: RawUnit): string {
  if (unit === "Crores" && !/\.\d{3}/.test(amount)) return amount;
  return new Exact(amount).div(perCrore[unit]).toFixed(2);
}

/**
 * Convert the figure a field stores. Capital spending is an outflow, so a cash flow statement usually prints it
 * in parentheses. The profile stores the amount spent, and the printed text stays in the source.
 */
export function storedAmount(field: string, printed: string, unit: RawUnit): string {
  return convertToCrores(field === "capex" ? printed.replace(/^-/, "") : printed, unit);
}

export function roundsToZero(raw: string, unit: RawUnit) {
  const amount = parseAmount(raw);
  return amount !== null && !new Exact(amount).isZero() && new Exact(convertToCrores(amount, unit)).isZero();
}

const scaleNames: [RawUnit, string][] = [
  ["Crores", "crores?|crs?\\b"], ["Lakhs", "lakhs?|lacs?"], ["Millions", "millions?|mns?\\b"],
  ["Thousands", "thousands?|['‘’]?000['‘’]?s?"],
];
const anyScale = scaleNames.map(([, words]) => words).join("|");
const rupee = "(?:₹|\\bINR\\b|\\bRs\\b\\.?|\\brupees\\b)";
const scaled = new RegExp(`(?:${rupee}\\s*\\.?\\s*(?:in\\s+)?|\\bin\\s+(?:${rupee}\\s*)?)(${anyScale})(?![\\p{L}\\d])`, "iu");
const unscaled = new RegExp(
  `(?:\\b(?:amounts?|figures?|currency)\\b[^.\\d]{0,40}\\bin\\s+(?:indian\\s+)?${rupee}|\\(\\s*(?:in\\s+)?(?:indian\\s+)?${rupee}\\s*\\)|\\bin\\s+(?:indian\\s+)?rupees\\b)(?!\\s*(?:in\\s+)?(?:${anyScale}))`, "iu");
const foreign = /[$€£¥]|\b(?:USD|EUR|GBP|JPY|CNY|AUD|CAD|billions?|bn)\b/i;
const perShare = /\bper\s+(?:equity\s+)?share\b|\bearnings\b|\bface value\b|\bEPS\b/i;

function scaleOf(word: string): RawUnit | null {
  return scaleNames.find(([, words]) => new RegExp("^(?:" + words + ")$", "i").test(word))?.[0] ?? null;
}

/**
 * Read a unit from a heading such as "(₹ in lakhs)". An amount in a sentence, such as
 * "₹5 crore", describes one figure and must never rescale the table around it.
 */
export function detectUnit(text: string): RawUnit | "other" | null {
  if (foreign.test(text)) return "other";
  const match = scaled.exec(text);
  if (match) return scaleOf(match[1]!);
  return !perShare.test(text) && unscaled.test(text) ? "Rupees" : null;
}

/** The headings on one line can name both sets of statements. That line settles nothing. */
export function detectScope(text: string): Scope | null {
  const standalone = /\b(?:stand[- ]?alone|unconsolidated|separate financial statements?)\b/i.test(text);
  const consolidated = /\bconsolidated\b/i.test(text);
  return standalone === consolidated ? null : standalone ? "standalone" : "consolidated";
}

export type Period = { start: number; end: number; fiscalYear: number | null; iso: string | null };
const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const monthNumber = (name: string) => monthNames.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const century = (year: string) => year.length === 2 ? 2000 + Number(year) : Number(year);

function isoDate(year: number, monthIndex: number, day: number) {
  const iso = [year, String(monthIndex).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  const date = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

type Reader = [RegExp, (match: RegExpExecArray) => { iso?: string | null; year?: number } | null];
const dates: Reader[] = [
  [/\b(\d{4})-(\d\d)-(\d\d)\b/g, m => ({ iso: isoDate(Number(m[1]), Number(m[2]), Number(m[3])) })],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]*${month}\\.?[\\s,'’-]*(\\d{4}|\\d\\d)\\b`, "gi"),
    m => ({ iso: isoDate(century(m[3]!), monthNumber(m[2]!), Number(m[1])) })],
  [new RegExp(`\\b${month}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"),
    m => ({ iso: isoDate(Number(m[3]), monthNumber(m[1]!), Number(m[2])) })],
  [/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d\d)\b/g,
    m => ({ iso: isoDate(century(m[3]!), Number(m[2]), Number(m[1])) })],
];
const years: Reader[] = [
  [/\bF\.?Y\.?\s*['’]?(\d{4}|\d\d)(?:\s*[-–/]\s*(\d{4}|\d\d))?\b/gi, m => ({ year: century(m[2] ?? m[1]!) })],
  [/\b(20\d\d)\s*[-–/]\s*(\d{4}|\d\d)\b/g,
    m => century(m[2]!) === Number(m[1]) + 1 ? { year: century(m[2]!) } : null],
];
const yearsOnly = /^(?:(?:particulars|schedule|notes?|no|march|31|as|at|on|year|ended|\W)+)?(?:20\d\d\W*){2,}$/i;

/** Find reporting periods in reading order. A year-end date names the fiscal year it closes. */
export function detectPeriods(text: string, yearEndMonth = 3): Period[] {
  const found: Period[] = [];
  let rest = text;
  for (const [pattern, read] of [...dates, ...years]) {
    for (const match of [...rest.matchAll(pattern)]) {
      const value = read(match);
      if (!value || value.iso === null) continue;
      const end = match.index + match[0].length;
      const closes = value.iso ? Number(value.iso.slice(5, 7)) === yearEndMonth : true;
      found.push({
        start: match.index, end, iso: value.iso ?? null,
        fiscalYear: value.year ?? (closes ? Number(value.iso!.slice(0, 4)) : null),
      });
      rest = rest.slice(0, match.index) + " ".repeat(match[0].length) + rest.slice(end);
    }
  }
  if (!found.length && yearsOnly.test(text.trim())) {
    for (const match of text.matchAll(/\b20\d\d\b/g)) {
      found.push({ start: match.index, end: match.index + 4, fiscalYear: Number(match[0]), iso: null });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

export function fiscalYearOf(label: string | null | undefined, yearEndMonth = 3): number | null {
  if (!label) return null;
  const [period] = detectPeriods(label, yearEndMonth);
  if (period) return period.fiscalYear;
  const bare = /^\s*(20\d\d|\d\d)\s*(?:[-–/]\s*(\d{4}|\d\d)\s*)?$/.exec(label);
  return bare ? century(bare[2] ?? bare[1]!) : null;
}

export const fiscalLabel = (year: number) => "FY" + String(year % 100).padStart(2, "0");

/** Dates for a fiscal year, given the company's MM-DD year end. */
export function fiscalDates(year: number, yearEnd: string) {
  const [closing, day] = yearEnd.split("-").map(Number) as [number, number];
  // Day zero of the next month is the last day, so 02-28 also closes a leap year on the 29th.
  const last = (y: number) => new Date(Date.UTC(y, closing, 0)).getUTCDate();
  const monthEnd = day >= last(2001);
  const close = (y: number) => new Date(Date.UTC(y, closing - 1, monthEnd ? last(y) : day));
  const start = close(year - 1);
  start.setUTCDate(start.getUTCDate() + 1);
  return { periodStart: start.toISOString().slice(0, 10), periodEnd: close(year).toISOString().slice(0, 10) };
}

export type Row = { label: string; cells: string[]; inlineUnit: RawUnit | null };
const lastCell = new RegExp(
  "(?:^|[\\s|:])((?:[-−–]?\\(?\\s?(?:(?:₹|INR|Rs\\.?)\\s?)?[-−–]?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?\\))?)|[-−–—]|nil)[\\s|]*$", "i");
const inlineScale = new RegExp("(\\d\\)?)\\s*(" + anyScale + ")\\.?\\s*$", "i");

/** Split a statement line into its label and the unbroken run of amounts that ends it. */
export function splitRow(text: string, yearEndMonth = 3): Row {
  let rest = text;
  for (const { start, end } of detectPeriods(text, yearEndMonth)) {
    rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
  }
  const inline = inlineScale.exec(rest);
  if (inline) rest = rest.slice(0, inline.index + inline[1]!.length);
  const cells: string[] = [];
  for (let match = lastCell.exec(rest); match; match = lastCell.exec(rest)) {
    cells.unshift(match[1]!.trim());
    rest = rest.slice(0, match.index);
  }
  return { label: rest.trim(), cells, inlineUnit: inline ? scaleOf(inline[2]!) : null };
}

export type Heading<T> = { value: T; page: number; line: number; text: string };
export type Basis = {
  columns: Period[];
  notes: boolean;
  scope?: Heading<Scope>;
  unit?: Heading<RawUnit | "other">;
};

/** A range names one period by its end. A year repeated in brackets adds no column. */
function columnsOf(text: string, periods: Period[]) {
  return periods.filter((period, index) => {
    const next = periods[index + 1];
    if (next && /^\s*(?:to|till|until|through|-|–)\s*$/i.test(text.slice(period.end, next.start))) return false;
    const previous = periods[index - 1];
    return !previous || period.fiscalYear === null || previous.fiscalYear !== period.fiscalYear;
  });
}

const otherDates = /\b(?:matur\w*|repay\w*|due|incorporat\w*|dated|valid|sanction\w*)\b/i;
const headingWords = /\b(?:as\s+(?:at|on)|(?:year|period|quarter|months?)\s+ended|balance\s+sheet|statement|particulars|notes?)\b/i;
/** A sentence that mentions a year is not a column heading. */
function isHeading(text: string, periods: Period[]) {
  const letters = text.replace(/[^\p{L}]/gu, "").length;
  if (periods.length > 1) return letters < 120;
  return periods[0]?.fiscalYear != null && (letters < 32 || headingWords.test(text) && letters < 90 && !/\p{L}[.;,]\s*$/u.test(text));
}

/**
 * Carry the latest unit, scope and column headings down each page. A heading on the
 * figure's own line applies to that line only.
 */
export function readHeadings(pages: string[], skip: (text: string) => boolean = () => false, yearEndMonth = 3) {
  const lines = new Map<string, Basis>();
  const current: Basis = { columns: [], notes: false };
  pages.forEach((page, p) => {
    let previous = -9;
    current.notes = false;
    page.split(/\r?\n/).forEach((text, i) => {
      if (skip(text)) return;
      const at = { page: p + 1, line: i + 1, text: text.trim() };
      const periods = columnsOf(text, detectPeriods(text, yearEndMonth));
      const hasFigures = splitRow(text, yearEndMonth).cells.some(cell => /\d/.test(cell) && !/^\d{1,2}$/.test(cell))
        || /\d[\d,.]*\s*%/.test(text);
      const unit = detectUnit(text);
      const scope = text.length <= 160 ? detectScope(text) : null;
      const local: Partial<Basis> = {};
      if (/\bnotes?\b/i.test(text) && text.length <= 160) current.notes = true;
      if (scope) current.scope = { value: scope, ...at };
      if (unit === "other" && hasFigures) local.unit = { value: "other", ...at };
      else if (unit) current.unit = { value: unit, ...at };
      if (periods.length && !otherDates.test(text)) {
        if (!hasFigures && isHeading(text, periods)) {
          const [first] = periods;
          const [last] = current.columns.slice(-1);
          // Some parsers place each column heading on its own line.
          const stacked = periods.length === 1 && i - previous <= 2 && current.columns.length > 0;
          if (!stacked) current.columns = periods;
          else if (first!.fiscalYear !== last!.fiscalYear) current.columns = [...current.columns, first!];
          previous = i;
        } else if (hasFigures) local.columns = periods;
      }
      lines.set(at.page + ":" + at.line, { ...current, ...local });
    });
  });
  return lines;
}

/**
 * Pick the one amount that belongs to a fiscal year. Returns null when the number of
 * amounts and column headings disagree, so a prior year can never stand in for the current one.
 */
export function cellForYear(row: Row, basis: Basis, year: number | null): string | null {
  const { columns, notes } = basis;
  let { cells } = row;
  const width = Math.max(1, columns.length);
  const reference = cells[0] ?? "";
  if (cells.length === width + 1
    && (columns.length > 1 || notes) && (/^\d{1,2}$/.test(reference) || notes && /^\d{1,2}\.\d{1,2}$/.test(reference))) {
    cells = cells.slice(1);
  }
  if (cells.length !== width) return null;
  if (columns.length < 2) {
    const [only] = columns;
    return only && year !== null && only.fiscalYear !== year ? null : cells[0]!;
  }
  if (year === null) return null;
  const matches = columns.flatMap((column, index) => column.fiscalYear === year ? [index] : []);
  return matches.length === 1 ? cells[matches[0]!]! : null;
}

const ledgerMoney = {
  loan: ["principalOutstanding", "monthlyRepayment"],
  project: ["initialInvestment", "additionalCapital", "annualRevenue", "operatingCosts", "remainingCapex", "liquidationValue"],
};
export function isMoneyField(kind: DraftRecord["kind"], field: string) {
  return (kind === "loan" || kind === "project" ? ledgerMoney[kind] : fields[kind]).includes(field);
}

/** The printed unit shared by a record's amounts. */
export function unitOf(row: DraftRecord): RawUnit | null {
  for (const [key, cell] of Object.entries(row.fields)) {
    if (isMoneyField(row.kind, key) && cell.source?.rawUnit) return cell.source.rawUnit;
  }
  return null;
}

/** Convert again from the printed amounts. A reviewer's own figure is already in crores. */
export function applyUnit<T extends DraftRecord>(row: T, unit: RawUnit): T {
  const next = Object.fromEntries(Object.entries(row.fields).map(([key, cell]) => {
    if (key === "unit") return [key, { ...cell, value: "INR crore" }];
    const { source } = cell;
    if (!isMoneyField(row.kind, key) || !source) return [key, cell];
    const amount = parseAmount(source.rawValue);
    const value = cell.corrected || amount === null ? cell.value : storedAmount(key, amount, unit);
    return [key, { ...cell, value, source: { ...source, rawUnit: unit } }];
  }));
  return { ...row, fields: next };
}

export const hasFigures = (row: DraftRecord) => fields[row.kind].some(key => row.fields[key]?.value?.trim());

export type AsideReason = "prior_year" | "standalone" | "blank";

/** Records left out of confirmation until a reviewer includes them. */
export function asideReason(row: DraftRecord, rows: DraftRecord[], yearEndMonth = 3): AsideReason | null {
  if (row.kind === "loan" || row.kind === "project") return null;
  const statements = rows.filter(item => item.kind !== "loan" && item.kind !== "project" && hasFigures(item));
  if (!hasFigures(row)) return "blank";
  const scope = (item: DraftRecord) => item.fields.scope?.value;
  if (scope(row) === "standalone" && statements.some(item => scope(item) === "consolidated")) return "standalone";
  const year = (item: DraftRecord) => fiscalYearOf(item.fields.periodLabel?.value, yearEndMonth);
  const latest = Math.max(...statements.filter(item => scope(item) === scope(row)).map(item => year(item) ?? 0));
  const own = year(row);
  return own !== null && own < latest ? "prior_year" : null;
}
