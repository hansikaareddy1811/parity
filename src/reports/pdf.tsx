import { Document, Font, Page, Path, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { Fragment } from "react";
import { display, type Cell, type Dossier, type Table } from "./dossier";
import { family, loadDevanagari, supportsGlyph } from "./devanagari";

const ink = "#161514";
const muted = "#655E53";
const line = "#DACBB5";
const signal = { bad: "#C83E2B", good: "#2E6F56", watch: "#B87A28" };
const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 9, color: ink, padding: "68 36 55" },
  header: {
    position: "absolute", top: 25, left: 36, right: 36, flexDirection: "row",
    justifyContent: "space-between", alignItems: "center", borderBottom: "1.25 solid #161514", paddingBottom: 8,
  },
  brand: { fontFamily: "Times-Roman", fontSize: 21, letterSpacing: -0.7 },
  code: { fontFamily: "Courier-Bold", fontSize: 8.5, color: muted, letterSpacing: 0.5 },
  title: { fontFamily: "Times-Roman", fontSize: 31, letterSpacing: -0.7, marginTop: 8 },
  scope: { marginTop: 3, fontSize: 9.5, lineHeight: 1.35, color: muted },
  summary: { marginTop: 15, borderTop: "1 solid #161514", borderBottom: "1 solid #DACBB5", flexDirection: "row" },
  stat: { width: "33.333%", paddingVertical: 10, paddingHorizontal: 8 },
  value: { fontFamily: "Courier-Bold", fontSize: 17, marginTop: 6, letterSpacing: -0.5 },
  note: { marginTop: 9, lineHeight: 1.4, fontSize: 9.2 },
  label: { fontFamily: "Helvetica-Bold", fontSize: 10, marginBottom: 6, marginTop: 15 },
  row: { display: "flex", flexDirection: "row", borderBottom: "0.45 solid #DACBB5" },
  cell: { paddingHorizontal: 4, paddingVertical: 6, fontSize: 9, lineHeight: 1.22 },
  dense: { paddingVertical: 4.4 },
  heading: { fontFamily: "Helvetica-Bold", fontSize: 8, color: muted },
  source: { color: muted, fontSize: 8.5, lineHeight: 1.4, marginTop: 14 },
  footer: {
    position: "absolute", bottom: 27, left: 36, right: 36, flexDirection: "row",
    justifyContent: "space-between", borderTop: "0.6 solid #DACBB5", paddingTop: 8,
  },
});

function paperText(value: string) {
  // Keep signs and currency explicit in the PDF standard fonts.
  return value.replace(/[−–]/g, "-").replaceAll("₹", "INR ").replace(/[\r\n\t]+/g, " ");
}

// Break only where a long word was marked. Prose keeps whole words instead of the default English hyphenation.
Font.registerHyphenationCallback(word => word.split("\u00ad"));

const needsFont = /[^\u0000-\u00ff–—‘’“”•…€]/u;

// React PDF clips a single word wider than the page. Break long identifiers
// without introducing hyphens or separating a letter from its combining marks.
function wrapLabel(text: string) {
  return text.replace(/\S{43,}/gu, word => {
    const letters = Array.from(new Intl.Segmenter().segment(word), item => item.segment);
    return letters.map((letter, i) => i && i % 42 === 0 ? "\n" + letter : letter).join("");
  });
}

function typeset(text: string, label = false) {
  if (!needsFont.test(text)) return label ? wrapLabel(text) : text;
  // The bundled Noto face also covers extended Latin. Avoid silently mapping
  // unsupported code points to unrelated letters in the PDF standard fonts.
  const runs: { noto: boolean; text: string }[] = [];
  for (const char of text.normalize("NFC")) {
    const noto = !!supportsGlyph(char);
    const glyph = !noto && needsFont.test(char)
      ? "[U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0") + "]" : char;
    if (runs.at(-1)?.noto === noto) runs.at(-1)!.text += glyph;
    else runs.push({ noto, text: glyph });
  }
  return runs.map(({ noto, text }, index) => {
    const value = label ? wrapLabel(text) : text;
    return noto ? <Text key={index} style={{ fontFamily: family }}>{value}</Text> : value;
  });
}

function content(cell: Cell) {
  const value = paperText(display(cell));
  return value.length > 15 && cell.format === "text" && !needsFont.test(value)
    ? value.replace(/(\S{13})(?=\S)/g, "$1\u00ad") : value;
}

function Ledger({ table, dense, last }: { table: Table; dense: boolean; last: boolean }) {
  const cell = dense ? [styles.cell, styles.dense] : [styles.cell];
  // The source line follows the last table. Keep part of that table with it, so the line never stands alone.
  const tail = last ? 42 : 0;
  return (
    <View minPresenceAhead={tail}>
      <View fixed wrap={false}>
        <Text style={styles.label}>{table.title}</Text>
        <View style={[styles.row, { backgroundColor: "#F4EFE6" }]}>
          {table.columns.map(([label, width], index) => (
            <Text key={label} style={[...cell, styles.heading, {
              width: width + "%", textAlign: !table.rows.length || table.rows[0]?.[index]?.format === "text" ? "left" : "right",
            }]}>{label}</Text>
          ))}
        </View>
      </View>
      {table.rows.map((row, i) => (
        <View key={i} style={styles.row} wrap={false} minPresenceAhead={i === table.rows.length - 1 ? tail : 0}>
          {row.map((item, index) => {
            const numeric = item.format !== "text";
            const width = table.columns[index]![1];
            const value = content(item);
            const size = numeric ? Math.min(9, (width * 5.2 - 8) / (Math.max(value.length, 1) * 0.6)) : 9;
            return (
              <Text key={index} style={[...cell, {
                width: width + "%", color: item.tone ? signal[item.tone] : ink,
                textAlign: numeric ? "right" : "left", fontSize: size,
                fontFamily: numeric ? "Courier" : item.tone ? "Helvetica-Bold" : "Helvetica",
              }]}>{typeset(value)}</Text>
            );
          })}
        </View>
      ))}
      {!table.rows.length && <Text style={styles.cell}>{table.empty ?? "No verified entries."}</Text>}
    </View>
  );
}

export async function renderPdf(report: Dossier) {
  if (needsFont.test(JSON.stringify(report))) await loadDevanagari();
  const document = (
    <Document title="Parity Turnaround Dossier" author="Parity" subject={paperText(report.company)} language="en">
      {report.sections.map((section) => (
        <Page key={section.number} size="A4" style={styles.page}>
          <View fixed style={styles.header}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Svg width="18" height="18" viewBox="0 0 40 40">
                <Rect width="40" height="40" rx="4" fill="#191714" />
                <Path fill="#FAF7F2" d="M8 7h18l6 6v4h-7v-3H8zM8 16h7v14l-7 4z" />
                <Path fill="#D1A96D" d="M17 19h15v2l-5 5H17z" />
              </Svg>
              <Text style={styles.brand}>Parity</Text>
            </View>
            <Text style={styles.code}>TURNAROUND DOSSIER   /   {report.status.toUpperCase()}   /   {section.number}</Text>
          </View>
          <View wrap={false}>
            <Text style={styles.title}>{section.title}</Text>
            <Text style={styles.scope}>{typeset(report.company, true)}   /   {paperText(report.period)}</Text>
            <Text style={styles.scope}>Debt scenario   /   {typeset(report.scenario, true)}</Text>
            <View style={styles.summary}>
              {section.summary.map(([label, item], index) => (
                <View key={label} style={[styles.stat, { borderLeftWidth: index === 0 ? 0 : 0.6, borderLeftColor: line }]}>
                  <Text style={styles.code}>{label.toUpperCase()}</Text>
                  <Text style={[styles.value, { color: item.tone ? signal[item.tone] : ink }]}>{content(item)}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.note}>{typeset(paperText(section.note))}</Text>
          </View>
          {section.tables.map((table, index) => <Fragment key={table.title}>
            {/* Start a table on the next page when its first rows would not fit under the heading. */}
            <View minPresenceAhead={92} />
            <Ledger table={table} last={index === section.tables.length - 1}
            // Tighter rows keep a typical loan book and its covenants on one page.
            dense={section.tables.reduce((count, item) => count + item.rows.length, 0) >= 14} />
          </Fragment>)}
          <Text style={styles.source}>Source   /   {typeset(paperText(section.source))}</Text>
          <View fixed style={styles.footer}>
            <Text style={styles.code}>REVISION   /   {report.revision}</Text>
            <Text style={styles.code} render={({ pageNumber, totalPages }) => pageNumber + "  /  " + totalPages} />
          </View>
        </Page>
      ))}
    </Document>
  );
  return new Uint8Array(await renderToBuffer(document));
}
