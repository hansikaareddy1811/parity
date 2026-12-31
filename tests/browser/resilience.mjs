// Run against the local production demo. All files and browser profiles are synthetic.
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { extractText } from "unpdf";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const target = process.env.PARITY_URL || "http://localhost:3000";
const browser = await chromium.launch({ channel: process.env.HELIOS_BROWSER || "chrome", headless: true });
const failures = [];
const button = (root, name) => root.getByRole("button", { name, exact: true });
const simulate = page => button(page.locator(".rail"), "Simulate Turnaround").click();
async function check(name, path, test) {
  const context = await browser.newContext({ baseURL: target, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  await context.route("**/*", route => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    if (origin === target && (req.method() === "GET" || (req.method() === "POST" &&
      (pathname.startsWith("/api/export/") || (pathname === "/api/upload" && req.headers()["x-parity-preview"] === "1"))))) {
      return route.continue();
    }
    errors.push("Unexpected request " + req.method() + " " + pathname);
    return route.abort();
  });
  try {
    assert.equal((await page.goto(path)).status(), 200);
    await button(page.locator(".rail"), "Simulate Turnaround").waitFor();
    await test(page);
    assert.deepEqual(errors, []);
    console.log("PASS", name);
  } catch (e) {
    failures.push(name);
    console.error("FAIL", name, e.message, errors);
  } finally {
    await context.close();
  }
}

try {
  await check("Financial years follow navigation, isolate scenarios and reach both reports", "/radar", async page => {
    const picker = page.getByRole("combobox", { name: "Financial year", exact: true });
    const debt = page.locator(".kpi-value").first();
    async function navigate(route) {
      await page.locator('.rail a[href="/' + route + '"]').click();
      await page.waitForURL("**/" + route);
      await picker.waitFor();
    }
    async function company(name) {
      await button(page, "Active company").click();
      await page.getByRole("menuitem").filter({ hasText: name }).click();
    }
    assert.equal(await picker.inputValue(), "FY25");
    const ratios = page.locator("#ratio-ledger");
    const baseline = await ratios.innerText();
    await picker.focus();
    await picker.press("ArrowUp");
    assert.equal(await picker.inputValue(), "FY26");
    assert.notEqual(await ratios.innerText(), baseline);
    await navigate("survival");
    assert.equal(await picker.inputValue(), "FY26");
    assert.equal(await debt.innerText(), "₹14.50");
    await navigate("capital");
    assert.equal(await picker.inputValue(), "FY26");
    await navigate("debt");
    assert.equal(await debt.innerText(), "₹1,240.00");
    await simulate(page);
    assert.equal(await debt.innerText(), "₹1,130.50");
    await button(page, "Save Scenario").click();
    await page.getByLabel("Scenario name").fill("FY26 rescue");
    await button(page.getByRole("dialog"), "Save Scenario").click();
    await page.getByLabel("Load saved scenario").waitFor();
    await picker.selectOption("FY24");
    assert.equal(await debt.innerText(), "₹1,034.00");
    assert.equal(await page.getByLabel("Load saved scenario").count(), 0);
    await button(page.locator(".rail"), "Reset").click();
    await company("Kova Consumer");
    assert.equal(await picker.inputValue(), "FY25");
    await picker.selectOption("FY26");
    assert.equal(await debt.innerText(), "₹228.00");
    await company("Sample EV");
    assert.equal(await picker.inputValue(), "FY24");
    await navigate("data");
    await picker.selectOption("FY26");
    await page.reload();
    await page.locator('.rail [data-active="true"]').waitFor();
    assert.equal(await picker.inputValue(), "FY26");
    await navigate("dossier");
    const scenario = page.getByLabel("Debt scenario");
    await scenario.selectOption({ label: "FY26 rescue" });
    const report = page.locator("main article");
    assert.match(await report.innerText(), /2026-04-01/);
    for (const label of ["Download PDF", "Export Excel"]) {
      const [file] = await Promise.all([page.waitForEvent("download"), button(page, label).click()]);
      assert.equal(await file.failure(), null);
      if (label === "Export Excel") {
        const book = new ExcelJS.Workbook();
        await book.xlsx.readFile(await file.path());
        assert.match(book.worksheets[0].getCell("A3").text, /FY26/);
        assert.equal(book.worksheets[1].getCell("B10").text, "2026-04-01");
        assert.equal(book.worksheets[3].getCell("E10").value, 1130.5);
      } else {
        const { text } = await extractText(Uint8Array.from(await readFile(await file.path())), { mergePages: true });
        assert.match(text, /FY26/);
        assert.match(text, /1,130\.50/);
        assert.match(text, /2026-04-01/);
      }
    }
    await picker.selectOption("FY25");
    assert.equal(await scenario.inputValue(), "live");
    assert.match(await report.innerText(), /2025-04-01/);
    assert.doesNotMatch(await report.innerText(), /FY26 rescue/);
    await navigate("radar");
    assert.equal(await ratios.innerText(), baseline);
  });

  await check("The covenant floor and a narrow breach remain visually distinct", "/debt", async page => {
    await simulate(page);
    for (const [label, value] of [["Rate cut", "250"], ["Tenure extension", "59"]]) {
      const field = page.getByLabel(label + " exact value", { exact: true });
      await field.fill(value);
      await field.press("Enter");
    }
    await page.getByRole("tab", { name: "Covenant Breach Monitor" }).click();
    const row = page.getByRole("tabpanel").locator("tbody tr").filter({ hasText: "DSCR" }).first();
    await row.waitFor();
    const description = await row.innerText();
    assert.match(description, /breach/i);
    assert.match(description, /≥\s*1\.25×/);
    assert.match(description, /1\.2493×/);
    assert.equal(await page.locator(".kpi-value").nth(2).innerText(), "1.2493×");
    assert.match(await page.locator("[data-instrument=debt]").textContent(), /1\.2493×/);
    await page.locator('.rail a[href="/radar"]').click();
    await page.locator("#ratio-ledger").waitFor();
    assert.match(await page.locator("#ratio-ledger").innerText(), /1\.2493×/);
  });

  await check("Dismissing the rescue mission preserves the selected board proposal", "/debt", async page => {
    await simulate(page);
    await button(page, "Save Scenario").click();
    await page.getByLabel("Scenario name").fill("Board terms");
    await button(page.getByRole("dialog"), "Save Scenario").click();
    await page.getByLabel("Load saved scenario").waitFor();
    await button(page.locator("main"), "Reset").click();
    await page.locator('.rail a[href="/dossier"]').click();
    const scenario = page.getByLabel("Debt scenario");
    const [id] = await scenario.selectOption({ label: "Board terms" });
    const preview = await page.locator("main table").allInnerTexts();
    assert.ok(preview.length > 0);
    await button(page, "Dismiss rescue mission").click();
    await page.locator(".mission-bar").waitFor({ state: "detached" });
    assert.equal(await scenario.inputValue(), id);
    assert.deepEqual(await page.locator("main table").allInnerTexts(), preview);
    await simulate(page);
    assert.equal(await scenario.inputValue(), "live");
  });

  await check("Anonymous intake offers sign-in and never renders an upload control", "/data", async page => {
    await page.getByText("Sign in to upload your own company").waitFor();
    assert.equal(await page.locator("input[type=file]").count(), 0);
    assert.equal(await page.locator("main").getByRole("link", { name: "Sign in" }).getAttribute("href"), "/login?next=/data");
  });

  await check("Rapid keyboard changes survive reload and the 101st save preserves every prior scenario", "/debt", async page => {
    const key = "parity:sandbox:v1:sample-ev";
    const rate = page.getByRole("slider", { name: "Rate cut", exact: true });
    await rate.focus();
    for (let i = 0; i < 32; i++) await page.keyboard.press(i % 2 ? "Home" : "End");
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.debtControls.rateReductionBps === 25, key);
    // Prepare 99 unique synthetic drafts. Drive the two boundary saves through the dialog.
    await page.evaluate(key => {
      const state = JSON.parse(localStorage.getItem(key));
      state.savedScenarios = Array.from({ length: 99 }, (_, i) => ({
        id: crypto.randomUUID(), createdAt: new Date().toISOString(), name: "Draft " + i, controls: state.debtControls,
      }));
      localStorage.setItem(key, JSON.stringify(state));
    }, key);
    await page.reload();
    const options = page.getByLabel("Load saved scenario").locator("option");
    await options.nth(99).waitFor({ state: "attached" });
    assert.equal(await rate.getAttribute("aria-valuenow"), "25");
    const dialog = page.getByRole("dialog");
    async function save(name) {
      await button(page, "Save Scenario").click();
      await dialog.getByLabel("Scenario name").fill(name);
      await button(dialog, "Save Scenario").click();
    }
    await save("A".repeat(80));
    await dialog.waitFor({ state: "detached" });
    await options.nth(100).waitFor({ state: "attached" });
    const read = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)).savedScenarios, key);
    const complete = await read();
    assert.equal(complete.length, 100);
    assert.equal(complete[0].name, "A".repeat(80));
    await save("One too many");
    await dialog.getByRole("alert").filter({ hasText: "100 scenarios" }).waitFor();
    assert.deepEqual(await read(), complete);
    await button(dialog, "Cancel").click();
    await button(page.locator(".rail"), "Reset").click();
    await page.getByLabel("Load saved scenario").waitFor({ state: "detached" });
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
  });

  await check("Switching companies cancels an in-flight download from the previous dossier", "/dossier", async page => {
    const files = [];
    page.on("download", file => files.push(file));
    const start = Promise.withResolvers();
    const release = Promise.withResolvers();
    const finished = Promise.withResolvers();
    await page.route("**/api/export/excel", async route => {
      try {
        const response = await route.fetch({ timeout: 6000 });
        start.resolve(response.status());
        await release.promise;
        await route.fulfill({ response });
      } catch (error) {
        start.reject(error);
        finished.reject(error);
      } finally {
        finished.resolve();
      }
    }, { times: 1 });
    const exportButton = button(page, "Export Excel");
    try {
      await exportButton.click();
      assert.equal(await start.promise, 200);
      await button(page, "Active company").click();
      await page.getByRole("menuitem").filter({ hasText: "Kova Consumer Goods" }).click();
      await page.locator("main article").getByText(/Kova Consumer Goods/).first().waitFor();
    } finally {
      release.resolve();
    }
    await finished.promise;
    const [retry] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    assert.equal(await retry.failure(), null);
    assert.equal(files.length, 1);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(await retry.path());
    assert.match(book.worksheets[0].getCell("A3").text, /Kova Consumer Goods/);
  });

  for (const [format, label, contentType, body] of [
    ["pdf", "Download PDF", "text/html", "<html>Unavailable</html>"],
    ["pdf", "Download PDF", "application/pdf", "%PDF-1.7\ntruncated"],
    ["excel", "Export Excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "PK\u0003\u0004truncated"],
  ]) {
    await check("Reject " + contentType + " error body and retry " + format, "/dossier", async page => {
      const downloads = [];
      page.on("download", file => downloads.push(file.suggestedFilename()));
      await page.route("**/api/export/" + format, route => route.fulfill({ contentType, body }), { times: 1 });
      const action = button(page, label);
      await action.click();
      await page.waitForFunction(() => document.querySelector('[aria-label="Dossier options"]').getAttribute("aria-busy") === "false");
      assert.equal(await page.locator("main").getByRole("alert").count(), 1, "Expected a recoverable export warning");
      assert.deepEqual(downloads, []);
      const [file] = await Promise.all([page.waitForEvent("download"), action.click()]);
      assert.equal(await file.failure(), null);
      assert.deepEqual(downloads, ["turnaround-dossier." + (format === "pdf" ? "pdf" : "xlsx")]);
      assert.equal(await page.locator("main").getByRole("alert").count(), 0);
    });
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
