import { money } from "@/lib/format";
import { display, type Report, type Table } from "@/reports/sections";
import styles from "./dossier.module.css";

function Ledger({ table }: { table: Table }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={table.title}>
      <table className={styles.ledger}>
        <caption>{table.title}</caption>
        <thead>
          <tr>{table.columns.map(([label, width], index) => (
            <th key={label} scope="col" style={{ width: width + "%" }}
              className={!table.rows.length || table.rows[0]?.[index]?.format === "text" ? styles.left : ""}>{label}</th>
          ))}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.map((item, col) => (
                <td key={col} className={item.format === "text" ? styles.left : "mono"}>
                  {item.tone ? <span className={styles.signal}>
                    <span className={item.tone} aria-hidden />{display(item)}
                  </span> : display(item)}
                </td>
              ))}
            </tr>
          ))}
          {!table.rows.length && <tr><td colSpan={table.columns.length} className={styles.left}>
            {table.empty ?? "No verified entries."}
          </td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function ReportPreview({ report }: { report: Report & { revision?: string } }) {
  return (
    <article className={styles.report}>
      <header className={styles.mast}>
        <div className="eyebrow">Board report <span>/</span> {report.status}</div>
        <span className="mono">{report.company}</span>
      </header>
      {report.sections.map((section) => (
        <section key={section.number} className={styles.section}>
          <h2><span>{section.number}</span>{section.title}</h2>
          <dl className={styles.stats}>
            {section.summary.map(([label, cell]) => (
              <div key={label}>
                <dt className="eyebrow muted">{label}</dt>
                <dd className={"mono " + (cell.tone ?? "")}>{cell.format === "amount" ? money(cell.value) : display(cell)}</dd>
              </div>
            ))}
          </dl>
          <p className={styles.note}>{section.note}</p>
          {section.tables.map((table) => <Ledger key={table.title} table={table} />)}
          <p className={styles.source}>Source <span>/</span> {section.source}</p>
        </section>
      ))}
      <footer className={styles.mast}>
        <div className="eyebrow">Parity <span>/</span> {report.period}</div>
        <span className="mono">{report.revision ? "Revision " + report.revision : report.scenario}</span>
      </footer>
    </article>
  );
}
