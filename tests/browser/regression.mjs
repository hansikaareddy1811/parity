import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { createElement as h } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { simulateSurvival } from "../../src/engine/survival.ts";
import { evaluatePortfolio } from "../../src/engine/capital.ts";
import { num } from "../../src/lib/format.ts";
import { fieldLabel, rowKeys } from "../../src/lib/drafts.ts";
import { withWorkspace } from "./fixture.mjs";

let passes = 0;
const failures = [];
const role = (page, type, name) => page.getByRole(type, { name, exact: typeof name === "string" });
const button = (page, name) => role(page, "button", name);
const kpis = page => page.locator(".kpi-value").allTextContents();
const field = (page, name) => page.getByLabel(name + " exact value", { exact: true });
const decision = (page, project, value) => button(role(page, "group", project + " decision"), new RegExp("^" + value + "$", "i"));
const lock = page => button(page, "Confirm & Lock to Financial Profile");
async function edit(page, name, value) {
  const input = field(page, name);
  await input.fill(String(value));
  await input.press("Enter");
}
async function go(page, path) {
  const response = await page.goto(path);
  assert.equal(response.status(), 200, path);
  await page.locator("main h1").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (path === "/survival") await page.locator(".recharts-surface").first().waitFor();
}
async function upload(page, name, mimeType, buffer) {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer });
  const reply = page.waitForResponse(r => r.url().endsWith("/api/upload"));
  await button(page, "Import for review").click();
  assert.equal((await reply).status(), 200);
  await lock(page).waitFor();
}
async function confirm(page, name) {
  await lock(page).click();
  await page.getByText(name + " confirmed.", { exact: false }).waitFor();
}

async function run({ context, repo, ai, alpha, beta, errors }) {
  const id = alpha.companies[0].id;
  const secondId = beta.companies[0].id;
  const api = context.request;
  const baseline = await repo.getVerifiedProfile(id);

  async function test(name, scenario) {
    const page = await context.newPage();
    const others = [];
    try {
      await scenario(page, async () => {
        const another = await context.newPage();
        others.push(another);
        return another;
      });
      passes++;
      console.log("PASS", name);
    } catch (error) {
      failures.push(name);
      console.error("FAIL", name, error.stack?.slice(0, 850) ?? error);
    } finally {
      await Promise.all([page, ...others].map(tab => tab.close()));
    }
  }

  await test("Welcome shortcut, alerts, links, all 16 ratios and keyboard formula", async page => {
    await page.goto("/");
    await page.getByRole("link", {name:"Skip to Radar"}).click();
    await page.waitForURL("**/radar");
    assert.equal(new URL(page.url()).pathname, "/radar");
    assert.equal(await page.getByRole("article").count(), 10);
    assert.equal(await page.locator("tbody tr").count(), 16);
    await button(page, "Critical").click();
    assert.equal(await page.locator("article:has(a)").count(), 2);
    await button(page, "Warning").click();
    assert.equal(await page.locator("article:has(a)").count(), 2);
    await button(page, "All").click();
    const filter = page.getByLabel("Filter ratios");
    await filter.selectOption("liquidity");
    assert.equal(await page.locator("tbody tr").count(), 3);
    await filter.scrollIntoViewIfNeeded();
    await filter.focus();
    await page.keyboard.press("Tab");
    await page.getByRole("tooltip").waitFor();
    await page.keyboard.press("Escape");
    await role(page, "link", "Unlock cash").click();
    await page.waitForURL("**/survival");
  });

  await test("Six pages × two themes × seven viewport widths and mobile navigation", async page => {
    const overflow = [];
    for (const theme of ["light", "dark"]) {
      for (const path of ["/data", "/radar", "/survival", "/capital", "/debt", "/dossier"]) {
        await go(page, path);
        if (await page.locator("html").getAttribute("data-theme") !== theme) {
          await button(page, theme === "dark" ? "Dark mode" : "Light mode").click();
        }
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
        for (const width of [1440, 1024, 981, 820, 600, 390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          // Recharts uses ResizeObserver. Allow the chart to commit its new dimensions.
          if (path === "/survival") {
            await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth,
              undefined, { timeout: 1500 }).catch(error => {
              if (error.name !== "TimeoutError") throw error;
            });
          }
          const actual = await page.evaluate(() => document.documentElement.scrollWidth);
          if (actual > width) overflow.push({ path, theme, width, actual });
        }
      }
    }
    await button(page, "Open modules").click();
    await page.getByRole("dialog").getByRole("link", { name: /survival/i }).click();
    await page.waitForURL("**/survival");
    await button(page, "Light mode").click();
    assert.deepEqual(overflow, []);
  });

  await test("13 weekly rows match the engine for 32 extreme corners and exact reset", async page => {
    await go(page, "/survival");
    const profile = { ...baseline.survivalProfile, revenue: "1460.00", costOfGoodsSold: "912.50" };
    const names = ["Revenue drop", "AR delay", "AR tightening", "Inventory cut", "AP stretch"];
    const fields = ["revenueDropPct", "arDelayDays", "arTightenDays", "inventoryCutDays", "apStretchDays"];
    const max = [100, 91, profile.receivablesDays, profile.inventoryDays, 90];
    const initial = await kpis(page);
    for (let i = 0; i < 32; i++) {
      // Gray code changes one control per step, including combinations rarely set together.
      const mask = i ^ (i >> 1);
      const stress = {};
      for (const [j, name] of names.entries()) {
        const value = mask & (1 << j) ? max[j] : 0;
        if (await field(page, name).inputValue() !== String(value)) await edit(page, name, value);
        stress[fields[j]] = value;
      }
      const forecast = simulateSurvival(profile, stress);
      const actual = await page.locator("tbody tr td:last-child").allTextContents();
      assert.deepEqual(actual, forecast.adjustedWeeks.map(w => num(w.endingCash)), JSON.stringify(stress));
      assert.equal(await page.locator("tr[data-shortfall=true]").count(), forecast.adjustedDayZeroWeek === null ? 0 : 1);
    }
    await button(page, "Reset").click();
    assert.deepEqual(await kpis(page), initial);
  });

  await test("Out-of-range, fractional, blank and extreme slider inputs", async page => {
    for (const [path, label, value] of [
      ["/survival", "Revenue drop", 100], ["/survival", "Inventory cut", 1],
      ["/capital", "WACC sensitivity", 29.75], ["/debt", "Rate cut", 600], ["/debt", "Tenure extension", 60],
    ]) {
      await go(page, path);
      await edit(page, label, value);
      const before = await kpis(page);
      for (const invalid of ["-1", "9999999", "0.1234", "", "1e18"]) {
        await edit(page, label, invalid);
        assert.equal(await field(page, label).inputValue(), String(value), label + " " + invalid);
        assert.deepEqual(await kpis(page), before);
      }
    }
  });

  await test("Capital NPV at all 121 WACC steps, filters, expandable details and reset", async page => {
    await go(page, "/capital");
    const projects = baseline.projects;
    const rows = page.locator("table tbody tr:has([role=group])");
    for (let tick = 0; tick <= 120; tick++) {
      const rate = tick / 4;
      await edit(page, "WACC sensitivity", rate);
      const view = evaluatePortfolio(projects, rate);
      assert.deepEqual(await rows.locator("td:nth-child(3)").allTextContents(),
        view.projects.map(row => num(row.npv)), "WACC " + rate);
    }
    await button(page, "Reset WACC to 12%").click();
    assert.equal(await field(page, "WACC sensitivity").inputValue(), "12");
    const portfolio = evaluatePortfolio(projects);
    for (const [label, count] of [["Performing", portfolio.performingCount],
      ["Underperforming", portfolio.underperformingCount], ["All", projects.length]]) {
      await role(page, "tab", label).click();
      assert.equal(await rows.count(), count);
    }
    const details = rows.first().locator("button[aria-expanded]");
    await details.click();
    assert.equal(await details.getAttribute("aria-expanded"), "true");
    await page.getByText("Annual net cash").first().waitFor();
    await details.press("Enter");
    assert.equal(await details.getAttribute("aria-expanded"), "false");
  });

  await test("Debt ledger tabs, maximum relief, reset and invalid save names", async page => {
    await go(page, "/debt");
    const initial = await kpis(page);
    await role(page, "tab", "Covenant Breach Monitor").click();
    assert.equal(await page.locator("tbody tr").count(), baseline.covenants.length);
    const ledger = await page.getByRole("tabpanel").innerText();
    await edit(page, "Rate cut", 600);
    await edit(page, "Tenure extension", 60);
    assert.notEqual(await page.getByRole("tabpanel").innerText(), ledger);
    await button(page, "Reset").click();
    assert.deepEqual(await kpis(page), initial);
    assert.equal(await page.getByRole("tabpanel").innerText(), ledger);
    await role(page, "tab", "Loan Maturity Ledger").click();
    assert.equal(await page.locator("tbody tr").count(), baseline.loans.length);
    await button(page, "Save Scenario").click();
    const saveButton = button(page.getByRole("dialog"), "Save Scenario");
    assert.ok(await saveButton.isDisabled());
    await page.getByLabel("Scenario name").fill("    ");
    assert.ok(await saveButton.isDisabled());
    await page.keyboard.press("Escape");
    assert.equal((await repo.getWorkspace(id)).scenarios.length, 0);
  });

  await test("AI outage, retry, focus return and in-progress scenario preservation", async page => {
    try {
      ai.offline = true;
      await go(page, "/survival");
      await edit(page, "AR tightening", 2);
      await edit(page, "Inventory cut", 2);
      await edit(page, "AP stretch", 1);
      const slider = role(page, "slider", "AP stretch");
      await slider.focus();
      await page.keyboard.press("Control+k");
      await button(page, "Retry").waitFor();
      assert.ok(await button(page, /distress grade/i).isDisabled());
      ai.offline = false;
      await button(page, "Retry").click();
      await button(page, /distress grade/i).click();
      await page.getByText(/Distress grade F\./).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "slider");
      assert.deepEqual(await kpis(page), ["₹18.50", "Week 09", "₹15.50", "13+ wks"]);
    } finally { ai.offline = false; }
  });

  await test("Co-Pilot ignores unknown claim IDs and cites reviewed sources only", async page => {
    await go(page, "/radar");
    await button(page, /Co-Pilot/).click();
    const question = page.getByLabel("Question for Co-Pilot");
    const send = async () => {
      await question.fill("What is our total debt?");
      await button(page, "Send question").click();
    };
    ai.wrongId = true;
    try {
      await send();
      await page.getByText(/That figure is not in your verified financial profile/).waitFor();
      assert.equal(await page.getByRole("log").locator("summary").count(), 0);
    } finally { ai.wrongId = false; }
    await button(page, "Clear conversation").click();
    await send();
    await page.getByRole("log").locator("summary").first().click();
    const answer = await page.getByRole("log").innerText();
    assert.match(answer, /Source: Balance sheet/);
    assert.match(answer, /1,300\.00/);
  });

  await test("Export and upload invalid requests cannot mutate the profile", async () => {
    for (const kind of ["pdf", "excel"]) {
      for (const [query, status] of [["?scenarioId=missing", 400], ["?scenarioId=" + randomUUID(), 404],
        ["?scenarioId=baseline&scenarioId=baseline", 400], ["?revision=" + "0".repeat(24), 409]]) {
        const response = await api.get("/api/export/" + kind + query);
        assert.equal(response.status(), status, query);
        assert.doesNotMatch(response.headers()["content-type"], /pdf|spreadsheet/);
      }
    }
    const file = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
    for (const [multipart, status] of [
      [{ file: file("nothing.csv", "") }, 400], [{ file: file("wrong.xlsx", "text") }, 415],
      [{ file: file("bad.pdf", "no pdf") }, 415], [{ file: file("binary.csv", "\0") }, 415],
      [{ file: file("plain.txt", "text") }, 415], [{ file: file("file.csv", "a,b"), companyId: secondId }, 409],
    ]) assert.equal((await api.post("/api/upload", { multipart })).status(), status);
    assert.deepEqual(await repo.getVerifiedProfile(id), baseline);
  });

  await test("Rejected AI requests never reach the configured provider", async () => {
    const count = ai.calls.length;
    const question = { companyId: id, provider: "groq", question: "Total debt?" };
    for (const [override, status] of [[{ question: " " }, 400], [{ question: "x".repeat(1201) }, 400],
      [{ companyId: secondId }, 409], [{ provider: "openrouter" }, 503], [{ provider: "unknown" }, 400]]) {
      const r = await api.post("/api/copilot", { data: { ...question, ...override } });
      assert.equal(r.status(), status);
    }
    assert.equal(ai.calls.length, count);
  });

  await test("Unknown bank cannot be answered using a different lender", async page => {
    await go(page, "/radar");
    await button(page, /Co-Pilot/).click();
    await page.getByLabel("Question for Co-Pilot").fill("What is the interest rate for Fictional Bay Bank?");
    await button(page, "Send question").click();
    const log = page.getByRole("log");
    await log.getByText(/That figure is not|interest rate|%/i).last().waitFor();
    await page.waitForFunction(() => /That figure is not|%|could not reach/.test(document.querySelector('[role="log"]')?.innerText ?? ""));
    assert.match(await log.innerText(), /That figure is not in your verified financial profile/);
  });

  await test("Profile validation, concurrent edits, stale export refusal and refresh", async (page, tab) => {
    const stale = await tab();
    const report = await tab();
    await go(report, "/dossier");
    await go(stale, "/data");
    await go(page, "/data");
    await page.getByLabel(/Fiscal year end/).fill("02-30");
    await button(page, "Save profile").click();
    await page.getByText(/valid fiscal year end/).waitFor();
    assert.deepEqual(await repo.getVerifiedProfile(id), baseline);
    await page.getByLabel(/Fiscal year end/).fill("03-31");
    const label = "Test Holding " + randomUUID();
    await page.getByLabel("Company name").fill(label);
    await page.getByLabel("Heavy capex").check();
    await button(page, "Save profile").click();
    await page.getByText("Profile saved", { exact: true }).waitFor();
    await stale.getByLabel("Company name").fill("Outdated");
    await button(stale, "Save profile").click();
    await stale.getByText(/financial profile changed/).waitFor();
    const current = (await repo.getVerifiedProfile(id)).company;
    assert.equal(current.name, label);
    assert.ok(current.painPoints.includes("heavy_capex"));
    const rejection = report.waitForResponse(r => r.url().includes("/api/export/excel"));
    await button(report, /Export Excel/).click();
    assert.equal((await rejection).status(), 409);
    await report.getByText(/report changed/).waitFor();
    await button(report, "Refresh").click();
    await report.locator("article").getByText(label, { exact: true }).waitFor();
  });

  await test("CSV review, stale confirmation, lock, replay and propagation to debt", async (page, tab) => {
    const text = "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nIncome Bank,45,10.25,0.65,2029-04-30,yes,Equipment";
    await go(page, "/data");
    await upload(page, "loans.csv", "text/csv", Buffer.from(text));
    const stale = await tab();
    await go(stale, "/data");
    assert.equal(await stale.getByLabel("Principal Outstanding").inputValue(), "45");
    await page.getByLabel("Principal Outstanding").fill("55");
    await button(page, "Save edits").click();
    await page.getByText("Corrections saved for review.").waitFor();
    await lock(stale).click();
    await stale.getByText(/Review changed or already locked/).waitFor();
    await go(stale, "/debt");
    assert.doesNotMatch(await stale.locator("main").innerText(), /Income Bank/);
    await go(page, "/data");
    assert.equal(await page.getByLabel("Principal Outstanding").inputValue(), "55");
    await confirm(page, "loans.csv");
    await go(stale, "/debt");
    assert.match(await stale.locator("main").innerText(), /Income Bank/);
    assert.equal((await kpis(stale))[0], "₹1,355.00");
    const replay = await api.post("/api/upload", { multipart: {
      file: { name: "same-content.csv", mimeType: "text/csv", buffer: Buffer.from(text) },
    } });
    assert.equal(replay.status(), 409);
  });

  const project = "Micro Co";
  const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  async function change(page, value) {
    await decision(page, project, value).click();
    await page.getByText("Saved " + value + " for " + project + ".").waitFor();
  }
  async function save(page, name) {
    await button(page, "Save Scenario").click();
    await page.getByLabel("Scenario name").fill(name);
    await button(page.getByRole("dialog"), "Save Scenario").click();
  }

  await test("XLSX template import, capital exit and debt restructuring", async page => {
    const file = await api.get("/api/templates/project-ledger-template.xlsx");
    assert.equal(file.status(), 200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await file.body());
    book.worksheets[0].getRow(2).values = [project, 44, 0, 55, 13, 2, 20, 26, 31, 3, 5, "ongoing"];
    await go(page, "/data");
    await upload(page, "projects.xlsx", xlsx, await book.xlsx.writeBuffer());
    await page.getByLabel("Liquidation Value").fill("32");
    await confirm(page, "projects.xlsx");
    await go(page, "/capital");
    await change(page, "exit");
    await go(page, "/debt");
    await role(page, "switch", /Apply freed cash/).click();
    await edit(page, "Rate cut", 175);
    await edit(page, "Tenure extension", 12);
    assert.equal((await kpis(page))[0], "₹1,323.00");
    await save(page, "Test restructuring");
    await page.getByText(/Saved “Test restructuring”/).waitFor();
  });

  await test("Dossier selection, PDF pages, workbook cells and baseline switch", async page => {
    await go(page, "/dossier");
    const scenario = page.getByLabel("Debt scenario");
    assert.equal(await scenario.locator("option:checked").textContent(), "Test restructuring");
    const article = page.locator("article");
    assert.match(await article.innerText(), /Micro Co/);
    assert.match(await article.innerText(), /1,323\.00/);
    async function download(label, ext) {
      const [file] = await Promise.all([page.waitForEvent("download"), button(page, label).click()]);
      assert.equal(await file.failure(), null);
      assert.ok(file.suggestedFilename().endsWith(ext));
      return readFile(await file.path());
    }
    const pdf = await download(/Download PDF/i, ".pdf");
    const { text, totalPages } = await extractText(Uint8Array.from(pdf), { mergePages: true });
    assert.equal(totalPages, 4);
    assert.match(text, /Micro Co/);
    assert.match(text, /1,323\.00/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await download(/Export Excel/i, ".xlsx"));
    assert.deepEqual(book.worksheets.map(sheet => sheet.name), [
      "01_Health_Summary", "02_13Wk_Survival", "03_Project_Portfolio", "04_Debt_Restructuring",
    ]);
    assert.ok(book.worksheets[2].getSheetValues().flat().includes(project));
    assert.ok(book.worksheets[3].getSheetValues().flat().includes(1323));
    await scenario.selectOption("baseline");
    await page.waitForURL(/scenarioId=baseline/);
    await article.getByText(/1,355\.00/).first().waitFor();
  });

  const betaProfile = await repo.getVerifiedProfile(secondId);
  await test("Switching companies isolates projects, saved scenarios and stale actions", async (page, tab) => {
    const stale = await tab();
    await go(stale, "/capital");
    const [saved] = (await repo.getWorkspace(id)).scenarios;
    await go(page, "/debt");
    await page.getByLabel("Active company").selectOption(secondId);
    await page.waitForFunction(v => document.cookie.includes(v) || document.querySelector(".kpi-value")?.innerText === "₹1,300.00", secondId);
    await go(page, "/capital");
    assert.equal(await page.getByLabel("Active company").inputValue(), secondId);
    assert.doesNotMatch(await page.locator("main").innerText(), /Micro Co/);
    for (const ext of ["excel", "pdf"]) {
      assert.equal((await api.get("/api/export/" + ext + "?scenarioId=" + saved.id)).status(), 404);
    }
    await decision(stale, project, "continue").click();
    await stale.getByText(/Project unavailable for this company/).waitFor();
    assert.equal((await repo.getVerifiedProfile(id)).projects.find(p => p.name === project).decision, "exit");
    assert.deepEqual(await repo.getVerifiedProfile(secondId), betaProfile);
    await page.getByLabel("Active company").selectOption(id);
    await page.waitForFunction(() => document.body.innerText.includes("Micro Co"));
  });
  await context.clearCookies({ name: "helios-company" });

  await test("Debt Lab rejects a save after proceeds are withdrawn in another tab", async (page, tab) => {
    const earlier = (await repo.getWorkspace(id)).scenarios;
    await go(page, "/debt");
    await role(page, "switch", /Apply freed cash/).click();
    const capital = await tab();
    await go(capital, "/capital");
    await change(capital, "continue");
    await save(page, "Withdrawn funds");
    await page.getByText(/Could not save this scenario/).waitFor();
    assert.deepEqual((await repo.getWorkspace(id)).scenarios, earlier);
  });

  await test("Capital rejects an outdated decision from a second tab", async (page, tab) => {
    const newer = await tab();
    await go(page, "/capital");
    await go(newer, "/capital");
    await change(newer, "exit");
    await decision(page, project, "review").click();
    await page.getByText(/Saved review|Could not save this decision/).waitFor();
    assert.equal((await repo.getVerifiedProfile(id)).projects.find(p => p.name === project).decision, "exit");
  });

  await test("Two-page PDF mapping, incomplete draft refusal, manual correction and lock", async page => {
    const bytes = await renderToBuffer(h(Document, {},
      h(Page, {}, h(Text, {}, "Consolidated FY25 INR crore")),
      h(Page, {}, h(Text, {}, "Operating cash flow 220.00"))));
    await go(page, "/data");
    await upload(page, "statements.pdf", "application/pdf", bytes);
    const cash = async () => (await repo.getVerifiedProfile(id)).financialStatements
      .find(s => s.statementType === "cash_flow").operatingCashFlow;
    const before = await cash();
    await lock(page).click();
    await page.getByRole("alert").filter({ hasText: /Check Period Start/ }).waitFor();
    assert.equal(await cash(), before);
    await page.getByLabel("Period Start").fill("2024-04-01");
    await page.getByLabel("Period End").fill("2025-03-31");
    await page.getByLabel("Capex", { exact: true }).fill("360");
    await confirm(page, "statements.pdf");
    assert.equal(Number(await cash()), 220);
    await go(page, "/dossier");
    assert.match(await page.locator("article").innerText(), /−₹140\.00/);
  });

  await test("Production PDF route preserves Devanagari text in the company name", async page => {
    await go(page, "/data");
    const company = "सूर्य ऊर्जा";
    await page.getByLabel("Company name").fill(company);
    await button(page, "Save profile").click();
    await page.getByText("Profile saved", { exact: true }).waitFor();
    const response = await api.get("/api/export/pdf?scenarioId=baseline");
    assert.equal(response.status(), 200);
    const { text } = await extractText(Uint8Array.from(await response.body()), { mergePages: false });
    assert.equal(text.length, 4);
    assert.ok(text.every(section => section.includes(company)));
  });

  await test("FY26 confirmation never publishes an FY25 cash schedule in the board pack", async page => {
    await go(page, "/debt");
    await page.getByLabel("Active company").selectOption(secondId);
    await page.waitForFunction(() => document.querySelector(".kpi-value")?.innerText === "₹1,300.00");
    await go(page, "/data");
    assert.equal(await page.getByLabel("Active company").inputValue(), secondId);
    const pages = [];
    const records = beta.financialStatements.map(row => {
      const kind = row.statementType;
      const values = {
        ...row, ...row.lineItemsJson, periodLabel: "FY26", periodStart: "2025-04-01",
        periodEnd: "2026-03-31", scope: "Consolidated",
      };
      const fields = Object.fromEntries(rowKeys(kind).map(key => {
        const printed = String(values[key]);
        const sourceExcerpt = "FY26 " + fieldLabel(key) + " " + printed;
        const page = pages.push(h(Page, { key: pages.length }, h(Text, {}, sourceExcerpt)));
        return [key, { page, line: 1, printed, sourceExcerpt, confidence: "high" }];
      }));
      return { kind, fields };
    });
    ai.mapping = { is_verified: false, records };
    try {
      const file = await renderToBuffer(h(Document, {}, ...pages));
      await upload(page, "next-year.pdf", "application/pdf", file);
      const refusal = page.getByRole("alert").filter({ hasText: /forecast|schedule|period/i });
      await lock(page).click();
      await refusal.or(page.getByText(/next-year.pdf confirmed/)).first().waitFor();
      if (await refusal.isVisible()) return;
    } finally { delete ai.mapping; }
    await go(page, "/dossier");
    assert.match(await page.locator("main").innerText(), /FY26/);
    const preview = await page.locator("article").innerText();
    const pdf = await api.get("/api/export/pdf");
    const excel = await api.get("/api/export/excel");
    assert.equal(pdf.status(), 200);
    assert.equal(excel.status(), 200);
    const { text } = await extractText(Uint8Array.from(await pdf.body()), { mergePages: true });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await excel.body());
    const sheet = book.worksheets[1].getSheetValues().flat().join(" ");
    const stale = Object.entries({ preview, pdf: text, xlsx: sheet })
      .filter(([, content]) => content.includes("2025-04-01")).map(([label]) => label);
    assert.deepEqual(stale, [], "FY26 reports include weeks starting 2025-04-01");
  });

  await test("A private key stays scoped and clears on sign-out", async page => {
    await go(page, "/data");
    await button(page, "Add your own API key (BYOK)").click();
    await page.getByLabel("Model", { exact: true }).fill("helios-test");
    await page.getByLabel("API key", { exact: true }).fill("fixture-only");
    await button(page, "Save").click();
    await button(page, "BYOK · Groq").waitFor();
    const list = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("parity:byok:")));
    assert.equal((await list()).length, 1);
    assert.ok(!(await list()).includes("parity:byok:anon"));
    await page.keyboard.press("Control+k");
    const outgoing = page.waitForRequest(r => r.url().endsWith("/api/copilot") && r.method() === "POST");
    await button(page, /distress grade/i).click();
    const request = await outgoing;
    assert.ok(request.headers()["x-ai-api-key"] === "fixture-only");
    assert.ok(!request.postData().includes("fixture-only"));
    await page.getByRole("log").getByText(/Distress grade/).last().waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".rail").getByRole("button", {name:"Sign out"}).click();
    await page.waitForURL("**/radar");
    assert.deepEqual(await list(), []);
  });

  await test("No page exceptions or unexpected console errors", async () => assert.deepEqual(errors, []));
}

await withWorkspace(run);
console.log(passes + " passed, " + failures.length + " failed");
if (failures.length) process.exitCode = 1;
