import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { createElement as h } from "react";
import { Document, Image, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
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

  // Set PARITY_BROWSER_ONLY to a pattern to repeat one journey. The full run needs it unset.
  const only = process.env.PARITY_BROWSER_ONLY && new RegExp(process.env.PARITY_BROWSER_ONLY, "i");
  async function test(name, scenario) {
    if (only && !only.test(name)) return;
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
      ["/capital", "Cost of capital (WACC)", 29.75], ["/debt", "Rate cut", 600], ["/debt", "Tenure extension", 60],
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
      await edit(page, "Cost of capital (WACC)", rate);
      const view = evaluatePortfolio(projects, rate);
      assert.deepEqual(await rows.locator("td:nth-child(3)").allTextContents(),
        view.projects.map(row => num(row.npv)), "WACC " + rate);
    }
    await button(page, "Reset WACC to 12%").click();
    assert.equal(await field(page, "Cost of capital (WACC)").inputValue(), "12");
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
    assert.equal(await page.getByRole("tabpanel").locator("tbody tr").count(), baseline.covenants.length);
    const ledger = await page.getByRole("tabpanel").innerText();
    await edit(page, "Rate cut", 600);
    await edit(page, "Tenure extension", 60);
    assert.notEqual(await page.getByRole("tabpanel").innerText(), ledger);
    await button(page, "Reset").click();
    assert.deepEqual(await kpis(page), initial);
    assert.equal(await page.getByRole("tabpanel").innerText(), ledger);
    await role(page, "tab", "Loan Maturity Ledger").click();
    assert.equal(await page.getByRole("tabpanel").locator("tbody tr").count(), baseline.loans.length);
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

  await test("Follow-up questions keep the lender and open Debt Lab at the proposed terms without saving", async page => {
    const calls = ai.calls.length;
    await go(page, "/radar");
    await page.getByText(/Only FY25 is on file\. Historical trends open/).waitFor();
    await button(page, /Co-Pilot/).click();
    const log = page.getByRole("log");
    const ask = async (text, reply) => {
      await page.getByLabel("Question for Co-Pilot").fill(text);
      await button(page, "Send question").click();
      await log.getByText(reply).last().waitFor();
    };
    await ask("Which loan is causing the most pressure?", /Western Mobility Finance claims the most cash/);
    await ask("What if we extend that loan by 24 months?", /10\.43 Cr to ₹8\.94 Cr/);
    await ask("Compare that with selling an underperforming project", /the sale lowers monthly debt service further/);
    await button(log, "Apply the new terms in 04 DEBT LAB").click();
    await page.waitForURL("**/debt?**");
    assert.equal(await page.getByLabel("Apply terms to").evaluate(node => node.selectedOptions[0].text), "Western Mobility Finance");
    assert.equal(await page.getByRole("slider", { name: "Tenure extension", exact: true }).getAttribute("aria-valuenow"), "24");
    await page.getByText(/Nothing is saved until you save a scenario/).waitFor();
    // The same proposal applies again after the controls move.
    await button(page, "Reset").click();
    assert.equal(await page.getByLabel("Apply terms to").inputValue(), "");
    await button(page, /Co-Pilot/).click();
    await button(log, "Apply the new terms in 04 DEBT LAB").click();
    await page.locator('[role="slider"][aria-valuenow="24"]').waitFor();
    await button(page, /Co-Pilot/).click();
    await button(log, "Review the exit in 03 CAPITAL").click();
    await page.waitForURL("**/capital?**");
    assert.match(await page.locator('button[aria-expanded="true"]').innerText(), /Urban Charging Hubs/);
    assert.equal(ai.calls.length, calls, "A composed answer must not contact the provider");
    assert.deepEqual(await repo.getVerifiedProfile(id), baseline);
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
    assert.ok(totalPages >= 8);
    assert.match(text, /Micro Co/);
    assert.match(text, /1,323\.00/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await download(/Export Excel/i, ".xlsx"));
    assert.deepEqual(book.worksheets.map(sheet => sheet.name), [
      "01_Executive_Summary", "02_13Wk_Survival", "03_Project_Portfolio", "04_Debt_Restructuring",
      "05_Historical_Trends", "06_Risks", "07_Action_Plan", "08_Sources",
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
    // The title block of each of the eight sections names the company.
    assert.ok(text.filter(section => section.includes(company)).length >= 8);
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
    const renewal = /The\s+schedule\s+starts\s+2025-04-01/;
    for (const content of [preview, text]) assert.match(content, renewal);
    const stale = Object.entries({ preview, pdf: text, xlsx: sheet })
      // FY26 itself starts on 2025-04-01, so the source appendix prints it. The renewal notice names the old start date too.
      // Neither is a cash week.
      .filter(([, content]) => /2025-04-0[18]/.test(content.replace(/2025-04-01\s+2026-03-31/g, "").replace(renewal, ""))).map(([label]) => label);
    assert.deepEqual(stale, [], "FY26 reports include weeks starting 2025-04-01");
  });

  await test("A second verified year opens Historical Trends and earlier years stay on file", async page => {
    await go(page, "/data");
    await page.getByText("FY25 · FY26", { exact: true }).waitFor();
    await go(page, "/radar");
    const trends = page.locator("#trends");
    await trends.getByRole("table").waitFor();
    assert.deepEqual((await trends.locator("thead th").allInnerTexts()).slice(1, 3), ["FY25", "FY26"]);
    assert.equal(await trends.locator("tbody tr").count(), 10);
    assert.equal(await trends.locator("[data-chart]").count(), 4);
    await button(trends, "FY25").click();
    assert.equal((await trends.locator("thead th").allInnerTexts()).includes("FY26"), false);
  });

  await test("An outdated schedule renews in one step and a debt gap is explained without changing either figure", async page => {
    await page.goto("/survival");
    assert.equal(await page.getByLabel("Active company").inputValue(), secondId);
    assert.match(await page.locator("main").innerText(), /Needs renewal[\s\S]*Renew the weekly cash schedule/i);
    assert.equal(await page.locator(".recharts-surface").count(), 0);
    await role(page, "link", /Renew in 00 DATA/).click();
    await page.waitForURL("**/data#cash-schedule");
    const week = page.getByLabel("Receipts week 1", { exact: true });
    await week.waitFor();
    assert.equal(await week.inputValue(), beta.survivalProfiles[0].weeklyScheduleJson[0].inflows);
    await button(page, "Prefill from Verified Data").click();
    await page.getByRole("status").filter({ hasText: /figures? (?:is|are) filled/ }).waitFor();
    assert.equal(await page.locator('#cash-schedule-form [data-source="contractual"]').count(), 13);
    await button(page, "Confirm cash schedule").click();
    await page.getByText("The verified schedule covers 13 weeks", { exact: false }).waitFor();
    const renewed = (await repo.getVerifiedProfile(secondId)).survivalProfile;
    assert.equal(renewed.weeklyScheduleJson[0].weekStart, "2026-04-01");
    await go(page, "/survival");

    await go(page, "/data");
    await upload(page, "gap.csv", "text/csv", Buffer.from(
      "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nGap Bank,20,8,1,2030-01-01,no,"));
    await confirm(page, "gap.csv");
    const panel = page.locator("#reconciliation");
    await panel.getByText("Reconciliation required").waitFor();
    assert.match(await panel.innerText(), /₹1,300\.00 Cr[\s\S]*₹1,320\.00 Cr[\s\S]*−₹20\.00 Cr[\s\S]*Missing loan facility/);
    await button(panel, "Resolve / Explain difference").click();
    await panel.getByLabel(/Loan ledger/).check();
    await panel.getByLabel("Explanation").fill("Drawn after the close");
    await button(panel, "Save to audit trail").click();
    await panel.getByText("Difference explained").waitFor();
    const { financialStatements } = await repo.getVerifiedProfile(secondId);
    const balance = financialStatements.find(row => row.statementType === "balance_sheet" && row.periodLabel === "FY26");
    assert.equal(balance.totalDebt, "1300.00");
    assert.equal(balance.lineItemsJson.debtReconciliation.governs, "loan_ledger");
    await page.locator(".telemetry").getByText("₹1,320 Cr").waitFor();
    await go(page, "/debt");
    assert.match(await page.locator("main").innerText(), /View explanation in 00 DATA/);
  });

  await test("A new company opens each module from its own record", async page => {
    await go(page, "/data");
    const setup = page.locator("#private-company");
    await setup.getByText("Create a company").click();
    await setup.getByLabel("Company name").fill("Partial Records Co");
    await setup.getByLabel("Industry").fill("Testing");
    await button(setup, "Create company").click();
    await page.getByText("Financial profile · 0% complete").waitFor();
    assert.equal(await page.locator("[data-item][data-state=missing]").count(), 6);
    for (const [path, action, hash] of [
      ["/survival", /Enter in 00 DATA/, "cash-schedule"], ["/capital", /Upload in 00 DATA/, "project-ledger"],
      ["/debt", /Upload in 00 DATA/, "loan-ledger"], ["/dossier", /Upload in 00 DATA/, "balance-sheet"],
    ]) {
      await page.goto(path);
      await role(page.locator("main"), "link", action).click();
      await page.waitForURL("**/data#" + hash);
      if (hash === "cash-schedule") await page.getByLabel("AR days", { exact: true }).waitFor();
      else await page.locator("main").getByText(/template, then upload it here|consolidated statement as a digital or scanned PDF/).waitFor();
    }
    assert.equal((await api.get("/api/export/excel")).status(), 409);

    await go(page, "/radar");
    const faders = page.locator("button[data-pillar]");
    assert.deepEqual(await faders.evaluateAll(rows => rows.map(row => [row.dataset.status, row.dataset.position])), Array(6).fill(["required", "50"]));
    await faders.first().click();
    const details = page.locator("#pillar-details");
    await details.getByText("Confirm the balance sheet for the active reporting period.", { exact: false }).waitFor();
    await role(details, "link", /Upload in 00 DATA/).click();
    await page.waitForURL("**/data#balance-sheet");

    await upload(page, "only-loans.csv", "text/csv", Buffer.from(
      "lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nFirst Bank,80,9,2.5,2031-01-01,yes,Plant"));
    await confirm(page, "only-loans.csv");
    await page.getByText("Financial profile · 17% complete").waitFor();
    await go(page, "/debt");
    assert.deepEqual((await kpis(page)).slice(0, 2), ["₹80.00", "₹2.50"]);
    assert.match(await page.locator("main").innerText(), /Covenants not assessed/);
    assert.equal(await button(page, "Save Scenario").count(), 0);
    assert.match(await page.locator(".flight-strip .verified").innerText(), /Partial/);
    await go(page, "/radar");
    assert.match(await page.locator(".page-context").innerText(), /17% complete[\s\S]*Covenants not assessed/);
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/radar", "/data", "/survival", "/capital", "/debt", "/dossier"]) {
        await page.goto(path);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, path + " overflows at " + width);
      }
    }
    await go(page, "/radar");
    await page.getByLabel("Active company").selectOption(secondId);
    await page.waitForFunction(() => document.querySelector("button[data-pillar]")?.dataset.status !== "required");
  });

  const cite = (printed, page, line) => ({ printed, sourceExcerpt: printed, page, line, confidence: "high" });
  const incomeRecord = (period, scope, unit, page, values) => ({ kind: "income_statement", fields: {
    unit, scope, periodLabel: period, periodStart: null, periodEnd: null,
    ...Object.fromEntries(rowKeys("income_statement").slice(5).map((key, i) => [key, cite(values[i], page, i + 4)])),
  } });

  await test("A scanned page switches to a vision model, is read visually and is confirmed beside the document", async (page, tab) => {
    const table = [["Revenue from operations", "24", "1,46,000.00", "1,21,500.00"], ["Cost of goods sold", "25", "91,250.00", "80,100.00"],
      ["EBITDA", "", "12,400.00", "(2,310.00)"], ["Net profit", "", "(4,120.50)", "(9,800.00)"], ["Finance costs", "26", "15,600.00", "14,900.00"]];
    const title = ["Consolidated Statement of Profit and Loss", "(₹ in lakhs)", "Particulars   Note   FY25   FY24"];
    const artboard = await tab();
    await artboard.setViewportSize({ width: 900, height: 1200 });
    await artboard.setContent("<body style='font:20px serif;padding:60px'><h2>" + title[0] + "</h2><p>" + title[1] + "</p><table cellpadding=9 border=1>"
      + [["Particulars", "Note", "FY25", "FY24"], ...table].map(row => "<tr>" + row.map(cell => "<td>" + cell + "</td>").join("") + "</tr>").join("") + "</table>");
    const picture = await artboard.screenshot();
    const file = await renderToBuffer(h(Document, {},
      h(Page, { size: "A4", style: { padding: 40 } }, h(Text, {}, "Annual report of the group. This opening page has ordinary digital text about the company and its directors.")),
      h(Page, { size: "A4" }, h(Image, { src: { data: picture, format: "png" }, style: { width: 595, height: 790 } }))));
    ai.transcript = [...title, ...table.map(row => row.filter(Boolean).join("   "))];
    const column = index => table.map(row => row[index]);
    ai.mapping = { is_verified: false, records: [2, 3].map(index =>
      incomeRecord(cite(index === 2 ? "FY25" : "FY24", 2, 3), cite("Consolidated", 2, 1), cite("₹ in lakhs", 2, 2), 2, column(index))) };
    const calls = ai.calls.length;
    try {
      await go(page, "/data");
      await page.locator("input[type=file]").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: file });
      await button(page, "Import for review").click();
      const panel = role(page, "region", "Scanned pages");
      await panel.getByText("1 scanned page found").waitFor();
      assert.match(await panel.innerText(), /Page 2 is an image[\s\S]*Groq · helios-test reads text only/);
      assert.equal(ai.calls.length, calls, "No page or text may leave before a choice is made");
      await button(panel, "Enter figures manually").waitFor();
      if (process.env.PARITY_BROWSER_SHOTS) await page.screenshot({ path: process.env.PARITY_BROWSER_SHOTS + "/scan-panel.png", fullPage: true });
      await button(panel, "Switch to Gemini").click();
      assert.equal(await page.getByRole("dialog").getByRole("combobox").inputValue(), "gemini");
      await page.getByLabel("API key", { exact: true }).fill("fixture-only");
      await button(page, "Save").click();
      await button(panel, "Read with Gemini").click();
      await lock(page).waitFor();
      assert.equal(ai.images.length, 1);
      assert.match(ai.images[0], /^data:image\/png;base64,/);

      const viewer = role(page, "region", "Document scan.pdf");
      const canvas = viewer.locator("canvas[data-page='2']");
      await canvas.waitFor();
      await viewer.getByText("Visual OCR").waitFor();
      const ink = await canvas.evaluate(node => {
        const { data } = node.getContext("2d").getImageData(0, 0, node.width, node.height);
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] < 90) dark++;
        return dark;
      });
      assert.ok(ink > 1000, "The scanned page rendered blank");
      await button(viewer, "Prev").click();
      await viewer.locator("canvas[data-page='1']").waitFor();
      await viewer.getByText("Digital Text").waitFor();
      await button(page, "Show page 2 for Revenue").click();
      await canvas.waitFor();
      await viewer.getByLabel("Go to page").fill("1");
      await viewer.getByLabel("Go to page").press("Enter");
      await viewer.locator("canvas[data-page='1']").waitFor();

      const revenue = page.getByLabel("Revenue", { exact: true });
      const unit = page.getByLabel("Printed unit", { exact: true });
      assert.deepEqual([await unit.inputValue(), await revenue.inputValue(), await page.getByLabel("Net Income", { exact: true }).inputValue()],
        ["Lakhs", "1460.00", "-41.21"]);
      assert.equal(await page.getByLabel("Scope", { exact: true }).inputValue(), "consolidated");
      assert.equal(await page.getByLabel("Reporting year", { exact: true }).inputValue(), "FY25");
      await page.getByLabel("EBITDA", { exact: true }).fill("125");
      await unit.selectOption("Millions");
      assert.deepEqual([await revenue.inputValue(), await page.getByLabel("EBITDA", { exact: true }).inputValue()], ["14600.00", "125"]);
      await unit.selectOption("Lakhs");
      assert.equal(await revenue.inputValue(), "1460.00");
      await button(page, "Next record").click();
      assert.equal(await page.getByLabel(/Save this record/).isChecked(), false);
      assert.match(await page.locator("main").innerText(), /Previous year\. Select it[\s\S]*Confirmation saves 1 of 2 records/);
      assert.equal(await page.getByLabel("Revenue", { exact: true }).inputValue(), "1215.00");
      await button(page, "Previous record").click();
      await button(page, "Use 2024-04-01 to 2025-03-31").click();
      if (process.env.PARITY_BROWSER_SHOTS) {
        for (const [width, height] of [[1440, 1000], [820, 1100], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await role(page, "region", "Document scan.pdf").evaluate(node => node.parentElement.parentElement.scrollIntoView());
          await page.waitForTimeout(400);
          await page.screenshot({ path: process.env.PARITY_BROWSER_SHOTS + "/review-" + width + ".png" });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Review overflows at " + width);
        }
        await page.setViewportSize({ width: 1366, height: 930 });
        await button(page, "Dark mode").click();
        await role(page, "region", "Document scan.pdf").evaluate(node => node.parentElement.parentElement.scrollIntoView());
        await page.waitForFunction(() => document.getAnimations().every(item => item.playState === "finished"));
        await page.screenshot({ path: process.env.PARITY_BROWSER_SHOTS + "/review-dark.png" });
        await button(page, "Light mode").click();
      }
      const selected = await page.getByLabel("Active company").inputValue();
      await confirm(page, "scan.pdf");
      const saved = (await repo.getVerifiedProfile(selected)).financialStatements.filter(row => row.statementType === "income_statement");
      const current = saved.find(row => row.periodLabel === "FY25");
      assert.deepEqual([current.revenue, current.ebitda, current.netIncome, current.interestExpense], ["1460.00", "125", "-41.21", "156.00"]);
      assert.ok(!saved.some(row => row.periodLabel === "FY24"));
    } finally {
      delete ai.mapping;
      await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("parity:byok:")).forEach(key => localStorage.removeItem(key)));
    }
  });

  await test("Text drawn column by column is rebuilt with PDF.js and a blank page is not mistaken for a scan", async page => {
    const rows = [["Consolidated FY25 INR crore", ""], ["Revenue from operations", "1,460.00"], ["Cost of goods sold", "912.50"], ["EBITDA", "124.00"],
      ["Net profit", "(41.20)"], ["Finance costs", "156.00"], ["Other income", "11.00"], ["Employee costs", "88.00"], ["Depreciation", "61.00"], ["Other expenses", "72.00"]];
    const place = (text, left, index) => h(View, { key: left + text, style: { position: "absolute", left, top: 60 + index * 26 } }, h(Text, { style: { fontSize: 11 } }, text));
    const file = await renderToBuffer(h(Document, {}, h(Page, { size: "A4" },
      ...rows.map(([label], i) => place(label, 50, i)), ...rows.flatMap(([, amount], i) => amount ? [place(amount, 380, i)] : [])), h(Page, { size: "A4" })));
    ai.mapping = { is_verified: false, records: [{ kind: "income_statement", fields: {
      unit: cite("INR crore", 1, 1), scope: cite("Consolidated", 1, 1), periodLabel: cite("FY25", 1, 1), periodStart: null, periodEnd: null,
      ...Object.fromEntries(rowKeys("income_statement").slice(5).map((key, i) => [key, cite(rows[i + 1][1], 1, i + 2)])),
    } }] };
    try {
      await go(page, "/data");
      await page.locator("input[type=file]").setInputFiles({ name: "columns.pdf", mimeType: "application/pdf", buffer: file });
      await button(page, "Import for review").click();
      await lock(page).waitFor();
      const viewer = role(page, "region", "Document columns.pdf");
      await viewer.locator("canvas[data-page='1']").waitFor();
      await viewer.getByText("PDF.js Fallback").waitFor();
      assert.equal(await page.getByLabel("Net Income", { exact: true }).inputValue(), "-41.20");
      assert.match(await page.locator("main").innerText(), /No readable text on PDF pages 2\./);
      assert.equal(await role(page, "region", "Scanned pages").count(), 0);
    } finally { delete ai.mapping; }
  });

  const shot = async (page, name) => {
    if (process.env.PARITY_BROWSER_SHOTS) await page.screenshot({ path: process.env.PARITY_BROWSER_SHOTS + "/" + name + ".png" });
  };
  const type = async (page, label, value) => {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Enter");
  };

  await test("Covenants move from not assessed to live breaches in Debt Lab and Data Hub", async page => {
    await go(page, "/radar");
    await context.clearCookies({ name: "helios-company" });
    await context.addCookies([{ name: "helios-company", value: id, url: new URL(page.url()).origin }]);
    const none = { DSCR: null, DEBT_TO_EQUITY: null, CURRENT_RATIO: null, INTEREST_COVERAGE: null };
    const { loans, covenants } = await repo.getVerifiedProfile(id);
    for (const loan of loans) {
      const held = Object.fromEntries(Object.keys(none).map(metric =>
        [metric, covenants.find(row => row.loanId === loan.id && row.metric === metric)?.thresholdValue ?? null]));
      await repo.saveCovenants(id, loan.id, held, none);
    }
    await go(page, "/debt");
    assert.match(await page.locator(".kpi").nth(3).innerText(), /—[\s\S]*Covenants not assessed/);
    assert.equal(await role(page, "region", "Scenario comparison").getByText("Not assessed", { exact: true }).count(), 1);
    await role(page, "tab", "Covenant Breach Monitor").click();
    const lender = loans[0].lenderName;
    const editor = page.getByRole("form", { name: "Covenants for " + lender });
    await editor.getByLabel("Minimum DSCR").fill("about 1.25");
    await editor.getByText(/Enter each limit as a multiple/).waitFor();
    assert.ok(await button(editor, "Save").isDisabled());
    await editor.getByLabel("Minimum DSCR").fill("9.5x");
    await editor.getByLabel("Maximum debt to equity").fill("50");
    await button(editor, "Save").click();
    await page.getByRole("tabpanel").getByRole("table").waitFor();
    await editor.getByText("Covenants saved.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("tabpanel").locator("tbody tr").count(), 2);
    assert.equal((await kpis(page))[3], "1");
    await shot(page, "covenants-debt");

    await go(page, "/data");
    const block = page.locator("#covenants");
    await block.getByText("2 on file").waitFor();
    const form = block.getByRole("form", { name: "Covenants for " + lender });
    assert.equal(await form.getByLabel("Minimum DSCR").inputValue(), "9.5");
    // Another tab changes the same facility. This page must not overwrite it.
    const saved = Object.fromEntries(Object.keys(none).map(metric => [metric, { DSCR: "9.5000", DEBT_TO_EQUITY: "50.0000" }[metric] ?? null]));
    await repo.saveCovenants(id, loans[0].id, saved, { ...saved, DSCR: "0.1" });
    await form.getByLabel("Minimum DSCR").fill("2");
    await button(form, "Save").click();
    await form.getByText(/These covenants changed/).waitFor();
    await page.reload();
    assert.equal(await form.getByLabel("Minimum DSCR").inputValue(), "0.1");
    await shot(page, "covenants-data");
    await form.getByLabel("Minimum DSCR").fill("");
    await form.getByLabel("Maximum debt to equity").fill("");
    await button(form, "Save").click();
    await block.locator(".section-title").getByText("Covenants not assessed").waitFor();
    await form.getByText("Covenants removed for this lender.").waitFor();
    assert.deepEqual((await repo.getVerifiedProfile(id)).covenants, []);
  });

  await test("A proposal is planned within limits, saved for the company and protected from a stale tab", async (page, tab) => {
    await go(page, "/capital");
    const verified = await repo.getVerifiedProfile(id);
    const plan = page.locator("#allocation");
    await button(plan, "Add proposal").click();
    const dialog = page.getByRole("dialog");
    for (const [label, value] of [["Project name", "Cold Storage"], ["Initial capex", "4.5"], ["Working capital", "0.5"],
      ["Terminal value", "1"], ["Construction and ramp-up", "1"], ["Operating life", "4"]]) await dialog.getByLabel(label).fill(value);
    for (const [year, value] of [["Year 2", "2"], ["Year 3", "3"], ["Year 4", "3"], ["Year 5", "2.5"]]) await dialog.getByLabel(year, { exact: true }).fill(value);
    await shot(page, "proposal-form");
    await button(dialog, "Add proposal").click();
    await plan.locator("tbody[data-action=approve]").getByText("Cold Storage").waitFor();
    await type(page, "Available investment budget", "4.75");
    await plan.locator("tbody[data-action=defer]").getByText(/It needs ₹5\.00 Cr\. ₹4\.75 Cr is available\./).first().waitFor();
    await type(page, "Available investment budget", "12");
    await plan.locator("tbody[data-action=approve]").getByText("Cold Storage").waitFor();
    await page.getByText("Unsaved changes").waitFor();
    const stale = await tab();
    await go(stale, "/capital");
    await button(page, "Save plan").click();
    await page.getByText("Plan saved").waitFor();
    await type(stale, "Minimum cash reserve", "3");
    await button(stale, "Save plan").click();
    await stale.getByText(/The saved plan changed/).waitFor();
    await page.reload();
    await plan.locator("tbody[data-action=approve]").getByText("Cold Storage").waitFor();
    assert.equal(await page.getByLabel("Available investment budget", { exact: true }).inputValue(), "12");
    await plan.getByRole("button", { name: "Cold Storage" }).click();
    assert.equal(await role(plan, "region", "Cold Storage yearly cash flow").locator("tbody tr").count(), 6);
    await shot(page, "allocation");
    assert.deepEqual(await repo.getVerifiedProfile(id), verified);
    await go(page, "/debt");
    assert.doesNotMatch(await page.getByLabel("Load saved scenario").innerText(), /allocation/i);
  });

  await test("Lender terms are saved, compared, restored and reported", async page => {
    await go(page, "/debt");
    const { loans } = await repo.getVerifiedProfile(id);
    const lender = loans[0].lenderName;
    const before = await kpis(page);
    const lenders = role(page, "region", "Terms by lender");
    await lenders.getByRole("button", { name: new RegExp(lender) }).click();
    await button(lenders, "Set its own terms").click();
    await edit(page, "Interest-only period", 12);
    await edit(page, "Balloon at maturity", 25);
    await type(page, "Refinance or consolidation rate", "9.25");
    assert.equal(await field(page, "Rate reduction").count(), 0);
    await page.getByText(/Relief ends after month 12/).waitFor();
    const comparison = role(page, "region", "Scenario comparison");
    assert.match(await comparison.innerText(), /Balance due at maturity/);
    const planned = await kpis(page);
    assert.notDeepEqual(planned, before);
    await shot(page, "lender-terms");
    await button(page, "Save Scenario").click();
    await page.getByLabel("Scenario name").fill("Refinance one lender");
    assert.match(await page.getByRole("dialog").innerText(), /refinanced at 9\.25%, 12-month interest-only period, 25% balloon/);
    await button(page.getByRole("dialog"), "Save Scenario").click();
    await page.getByText(/Saved “Refinance one lender”/).waitFor();
    await page.reload();
    assert.deepEqual(await kpis(page), before);
    await page.getByLabel("Load saved scenario").selectOption({ label: "Refinance one lender" });
    assert.deepEqual(await kpis(page), planned);
    await go(page, "/dossier");
    await page.getByText("refinanced at 9.25%, 12-month interest-only period, 25% balloon").first().waitFor();
    for (const ext of ["pdf", "excel"]) assert.equal((await api.get("/api/export/" + ext)).status(), 200);
  });

  await test("A forecast is extended, rolled, linked to a debt plan and saved without changing verified records", async (page, tab) => {
    await go(page, "/survival");
    const verified = await repo.getVerifiedProfile(id);
    const ledger = role(page, "region", "Weekly forecast");
    await button(page, "26 weeks").click();
    await button(page, "Edit week 2").click();
    await type(page, "Receipts", "41");
    await page.getByText("Unsaved changes").waitFor();
    const stale = await tab();
    await go(stale, "/survival");
    await button(page, "Save plan").click();
    await page.getByText("Plan saved").waitFor();
    await button(stale, "52 weeks").click();
    await button(stale, "Save plan").click();
    await stale.getByText(/The saved plan changed/).waitFor();
    await page.reload();
    assert.equal(await ledger.locator("tbody tr").count(), 26);
    assert.match(await ledger.locator("tbody tr").nth(1).innerText(), /41\.00/);

    const opening = (await kpis(page))[0];
    await type(page, "Actual Receipts", "30");
    await type(page, "Actual Outflows", "31.5");
    await page.getByRole("button", { name: /Close week and roll forward/ }).click();
    await role(page, "region", "Completed weeks").waitFor();
    assert.notEqual((await kpis(page))[0], opening);
    await page.getByLabel("Debt plan").selectOption({ label: "Refinance one lender" });
    await button(page, "Restructured Debt Plan").click();
    await page.getByText(/Debt service over these 26 weeks is/).waitFor();
    await button(page, "Save plan").click();
    await page.getByText("Plan saved").waitFor();
    await shot(page, "forecast-plan");
    assert.deepEqual(await repo.getVerifiedProfile(id), verified);

    await go(page, "/radar");
    const summary = role(page, "region", "Baseline and combined turnaround");
    await summary.getByText("Week 26 closing cash").waitFor();
    const instrument = role(page, "region", "Precision Datum Rail");
    await button(instrument, "Combined").click();
    await instrument.getByLabel("Baseline to combined turnaround").waitFor();
    await shot(page, "radar-combined");
    await go(page, "/dossier");
    assert.equal(await page.getByLabel("Debt scenario").locator("option:checked").textContent(), "Refinance one lender");
    assert.match(await page.locator("article").innerText(), /26-Week Survival Plan[\s\S]*refinanced at 9\.25%/);
    const pdf = await api.get("/api/export/pdf");
    const { text } = await extractText(Uint8Array.from(await pdf.body()), { mergePages: true });
    assert.match(text, /Refinance one lender/);
    assert.equal((await api.get("/api/export/excel")).status(), 200);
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
