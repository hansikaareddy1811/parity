import ExcelJS from "exceljs";
import type { Cell, Dossier, Format } from "./dossier";

const ink = "FF161514";
const muted = "FF655E53";
const paper = "FFF4EFE6";
const hairline = "FFDACBB5";
const signal = { bad: "FFC83E2B", good: "FF2E6F56", watch: "FFB87A28" };
const formats: Record<Format, string> = {
  text: "@", integer: "0", amount: '"₹"#,##0.00;-"₹"#,##0.00;"₹"0.00',
  // The engine returns percentages in points, so the sign is a literal suffix.
  percent: '0.00"%"', multiple: '0.00"×"',
};

const widths: Record<string, number[]> = {
  "01": [24, 28, 23, 23],
  "02": [12, 18, 17, 17, 17, 17, 17],
  "03": [32, 18, 17, 17, 15, 20],
  "04": [32, 22, 18, 17, 17, 18],
  "05": [26, 17, 17, 17, 17, 17, 26, 14],
  "06": [8, 30, 48, 40, 18],
  "07": [58, 32, 18, 18],
  "08": [30, 18, 18, 26, 40, 24],
};

type Style = "mast" | "title" | "meta" | "summary" | "stat" | "note" | "section" | "header" | "data";
const filled = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

export async function renderWorkbook(report: Dossier) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Parity";
  workbook.title = "Parity Turnaround Dossier";
  workbook.subject = report.company + " / " + report.scenario;
  for (const section of report.sections) {
    const columns = widths[section.number]!;
    const sheet = workbook.addWorksheet(section.sheet, {
      views: [{ state: "frozen", ySplit: 4, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:4" },
      headerFooter: { oddFooter: "&LParity / Turnaround Dossier&R&P / &N" },
    });
    sheet.columns = columns.map((width) => ({ width }));
    let row = 0;

    // A single grid underlies the summary strip and each differently sized table.
    function write(items: (Cell | string)[], style: Style, spans: number[] = []) {
      const current = sheet.getRow(++row);
      let height = style === "title" ? 41 : style === "stat" ? 30 : 23;
      let start = 1;
      items.forEach((item, index) => {
        const end = index === items.length - 1 ? columns.length : start + (spans[index] ?? 1) - 1;
        if (end > start) sheet.mergeCells(row, start, row, end);
        const cell = current.getCell(start);
        const { value, format, tone, comparison }: Cell = typeof item === "string" ? { value: item, format: "text" } : item;
        const numeric = format !== "text";
        const color = style === "mast" ? paper : tone ? signal[tone] : ["meta", "note", "summary"].includes(style) ? muted : ink;
        const large = style === "stat" || style === "title";
        const size = style === "title" ? 20 : style === "stat" ? 14 : 10;
        cell.value = value ?? "—";
        cell.numFmt = comparison
          ? (comparison.prefix ? '"' + comparison.prefix + '"' : "") + "0." + "0".repeat(comparison.digits) + '"×"'
          : formats[format];
        cell.font = {
          name: style === "title" ? "Georgia" : numeric || style === "stat" ? "Consolas" : "Calibri",
          size, color: { argb: color },
          bold: ["mast", "header", "section", "stat"].includes(style) || !!tone,
        };
        cell.alignment = {
          vertical: "middle", horizontal: numeric && style !== "stat" ? "right" : "left",
          indent: 1, wrapText: !numeric, shrinkToFit: numeric,
        };
        if (style === "mast") cell.fill = filled(ink);
        if (["summary", "stat", "header"].includes(style)) cell.fill = filled(paper);
        if (["data", "stat", "header"].includes(style)) {
          cell.border = { bottom: { style: "thin", color: { argb: hairline } } };
        }
        if (!numeric) {
          const width = columns.slice(start - 1, end).reduce((sum, w) => sum + w, 0);
          const lines = Math.ceil((String(value).length + 4) * (size / 10) / (width * 0.86));
          height = Math.max(height, lines * size * 1.45 + (large ? 10 : 7));
        }
        start = end + 1;
      });
      current.height = Math.min(400, height);
    }

    const third = Math.floor(columns.length / 3);
    write(["PARITY     /     TURNAROUND DOSSIER     /     " + section.number + "     /     " + report.status.toUpperCase()], "mast");
    write([section.title], "title");
    write([report.company + "    ·    " + report.period], "meta");
    write(["Debt scenario    /    " + report.scenario], "meta");
    write(section.summary.map(([label]) => label), "summary", [third, third]);
    write(section.summary.map(([, item]) => item), "stat", [third, third]);
    write([section.note], "note");
    for (const table of section.tables) {
      const spans = table.columns.length === 3 && columns.length === 6 ? [2, 2] : [];
      write([table.title], "section");
      write(table.columns.map(([label]) => label), "header", spans);
      for (const items of table.rows) write(items, "data", spans);
      if (!table.rows.length) write([table.empty ?? "No verified entries."], "note");
    }
    write(["Source    /    " + section.source], "note");
    write(["Revision    /    " + report.revision], "note");
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
