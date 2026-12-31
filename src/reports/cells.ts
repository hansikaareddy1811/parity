import { covenantStyle, multiple, num, pct } from "@/lib/format";

/** The parts every section is built from. The preview, the PDF and the workbook render the same cells. */
export type Tone = "good" | "watch" | "bad";
export type Format = "text" | "amount" | "percent" | "multiple" | "integer";
export type Cell = { value: number | string | null; format: Format; tone?: Tone; comparison?: ReturnType<typeof covenantStyle> };
export type Table = {
  title: string;
  // Headers and percentage widths of the shared print columns.
  columns: [string, number][];
  rows: Cell[][];
  empty?: string;
};
export type Section = {
  number: string;
  title: string;
  sheet: string;
  summary: [string, Cell][];
  note: string;
  tables: Table[];
  source: string;
};

export const text = (value: string, tone?: Tone): Cell => ({ value, format: "text", tone });
export const figure = (value: Cell["value"], format: Format = "amount", tone?: Tone): Cell =>
  ({ value, format, tone });
export const percent = (value: number | null) => figure(value, "percent");

export function display(cell: Cell) {
  const { value, format } = cell;
  if (value === null) return "—";
  switch (format) {
    case "amount": return num(value);
    case "percent": return pct(value);
    case "multiple": return multiple(value, cell.comparison);
    default: return String(value);
  }
}
