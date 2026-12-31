// Production loopback, synthetic sandbox projections only. Never stages a document or saves a scenario.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "../../src/sandbox/presets.ts";
import { computeSandbox } from "../../src/sandbox/compute.ts";
import { num } from "../../src/lib/format.ts";

async function databaseHash() {
  try {
    return createHash("sha256").update(await readFile(".data/db.json")).digest("hex");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const before = await databaseHash();
const ids = Object.keys(SANDBOX_PRESETS);
const jobs = Array.from({ length: 50 }, (_, i) => {
  const id = ids[i % ids.length];
  const overlay = structuredClone(SOLVED_OVERLAYS[id]);
  overlay.debtControls = { rateReductionBps: (i % 25) * 25, tenureExtensionMonths: i, applyFreedCash: i % 2 === 0 };
  const computed = computeSandbox(SANDBOX_PRESETS[id], overlay);
  return { workspace: computed.workspace, computed, scenarioName: "Visitor " + String(i).padStart(2, "0") };
});

async function request(job, format) {
  const response = await fetch((process.env.PARITY_URL || "http://localhost:3000") + "/api/export/" + format, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(job), signal: AbortSignal.timeout(60000),
  });
  assert.equal(response.status, 200, job.scenarioName + " " + format);
  assert.match(response.headers.get("cache-control"), /no-store/);
  return new Uint8Array(await response.arrayBuffer());
}

try {
  const [sheets, pdfs] = await Promise.all([
    Promise.all(jobs.map(job => request(job, "excel"))),
    Promise.all(jobs.slice(0, 6).map(job => request(job, "pdf"))),
  ]);
  // Reopen the actual bytes and compare to the originating visitor, regardless of response order.
  for (const [i, data] of sheets.entries()) {
    const { workspace, computed, scenarioName } = jobs[i];
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(data);
    assert.equal(book.worksheets.length, 8);
    for (const sheet of book.worksheets) {
      assert.ok(sheet.getCell("A3").text.startsWith(workspace.company.name));
      assert.ok(sheet.getCell("A4").text.endsWith(scenarioName));
    }
    const [, cash, projects, debt] = book.worksheets;
    assert.equal(cash.getCell("G22").value, computed.survival.adjustedEndingCash);
    assert.equal(projects.getCell("E6").value, computed.portfolio.freedCashFromExits);
    assert.equal(debt.getCell("E10").value, computed.debt.after.totalDebt);
    assert.equal(debt.getCell("E11").value, computed.debt.after.monthlyDebtService);
    assert.equal(debt.getCell("E12").value, computed.debt.after.dscr);
    assert.equal(debt.getCell("E13").value, computed.debt.after.breachedCovenants);
  }
  for (const [i, bytes] of pdfs.entries()) {
    const { workspace, computed, scenarioName } = jobs[i];
    const { text } = await extractText(bytes, { mergePages: false });
    // A section can run over several pages. The page header carries its number.
    const section = number => text.filter(page => page.match(/TURNAROUND DOSSIER\s+\/[^/]+\/\s+(\d\d)/)?.[1] === number).join(" ").replace(/\s+/g, " ");
    for (let n = 1; n <= 8; n++) {
      const content = section("0" + n);
      assert.ok(content.includes(scenarioName));
      assert.ok(content.includes(workspace.company.name));
    }
    assert.ok(section("04").includes(num(computed.debt.after.totalDebt)));
    assert.ok(section("04").includes(num(computed.debt.after.monthlyDebtService)));
  }
  console.log("PASS", sheets.length, "workbooks and", pdfs.length, "PDFs exported concurrently across all three presets");
} finally {
  assert.equal(await databaseHash(), before, "Demo exports must leave the local store unchanged");
}
