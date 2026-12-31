// Start the production app on localhost:3000 first, then run node tests/browser/sandbox.mjs.
// Set PARITY_URL to test a server on another address.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { chromium } from "playwright-core";
import { extractText } from "unpdf";

const baseURL = process.env.PARITY_URL || "http://localhost:3000";
const cases = [
  { id: "sample-ev", company: "Sample EV & Solar Co.", grade: "F", week: 9, debt: 1300,
    projected: "D", after: 1190.50, closing: 86.20, exits: 109.50 },
  { id: "kova-consumer", company: "Kova Consumer Goods", grade: "D", week: 10, debt: 220,
    projected: "C", after: 175, closing: 40.16, exits: 45 },
  { id: "verve-precision", company: "Verve Precision Mfg", grade: "C", week: 11, debt: 600,
    projected: "B", after: 315, closing: 22.88, exits: 285 },
];

const amount = n => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const button = (root, name) => root.getByRole("button", { name, exact: true });
const rail = page => page.locator(".rail");
const overlayKey = preset => "parity:sandbox:v1:" + preset.id;
const errors = [];

async function databaseHash() {
  try {
    return createHash("sha256").update(await readFile(".data/db.json")).digest("hex");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function visitor(browser) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 },
    reducedMotion: "no-preference", serviceWorkers: "block" });
  context.setDefaultTimeout(12000);
  // Even a broken demo must never write to the local profile during this test.
  await context.route("**/*", route => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    if (origin === baseURL && pathname === "/api/copilot") {
      return route.fulfill({ json: { ok: false, message: "Offline" } });
    }
    if (origin === baseURL && (["GET", "HEAD"].includes(req.method()) ||
      (req.method() === "POST" && ["/api/export/excel", "/api/export/pdf"].includes(pathname)))) {
      return route.continue();
    }
    errors.push("Unexpected request " + req.method() + " " + pathname);
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", err => errors.push(err.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("response", res => { if (res.status() >= 400) errors.push(res.status() + " " + res.url()); });
  assert.equal((await page.goto("/radar")).status(), 200);
  await button(page, "Active company").waitFor();
  return page;
}

async function choose(page, preset) {
  await button(page, "Active company").click();
  await page.getByRole("menuitem", { name: /Upload Your Own Company/i }).waitFor();
  await page.getByRole("menuitem").filter({ hasText: preset.company }).click();
}

async function checkStatus(page, preset, solved) {
  const count = solved ? 3 : 0;
  const mission = page.getByRole("navigation", { name: "Rescue Mission" });
  await mission.getByRole("status").filter({ hasText: new RegExp(count + "\\s*/\\s*3") }).waitFor();
  assert.equal(await mission.locator('[data-done="true"] svg').count(), count);
  if (solved) {
    const green = await mission.locator("[data-done] i").evaluateAll(checks =>
      checks.every(el => getComputedStyle(el).backgroundColor === "rgb(46, 111, 86)"));
    assert.ok(green, "All three mission checks should be Moss Jade");
  }
  const strip = page.locator(".flight-strip");
  assert.ok((await button(strip, "Active company").textContent()).includes(preset.company));
  assert.equal((await strip.locator(".telemetry .grade-chip").innerText()).trim(), solved ? preset.projected : preset.grade);
  const data = (await strip.locator(".telemetry").innerText()).replaceAll(",", "");
  assert.match(data, solved ? />\s*13|beyond 13/i : new RegExp("Week\\s*" + preset.week + "\\b", "i"));
  assert.ok(data.includes(String(solved ? preset.after : preset.debt)), data);
  assert.equal(await page.getByRole("link", { name: /View Board Dossier/i }).isVisible(), solved);
}

async function instrument(page, kind, level) {
  const canvas = page.locator('[data-instrument="' + kind + '"][data-level="' + level + '"] canvas[data-engine]');
  await canvas.waitFor();
  await canvas.scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await page.waitForFunction(el => {
    const gl = el.getContext("webgl2");
    return gl && !gl.isContextLost() && gl.drawingBufferWidth > 1 && gl.drawingBufferHeight > 1;
  }, await canvas.elementHandle());
  // Let the damped transforms settle. Compare the geometry, excluding the HTML telemetry.
  await page.waitForTimeout(900);
  const { x, y, width, height } = await canvas.boundingBox();
  return page.screenshot({ clip: { x: x + width * 0.3, y: y + height * 0.2, width: width * 0.4, height: height * 0.6 } });
}

async function ask(page, preset) {
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  const log = dialog.getByRole("log");
  await dialog.waitFor();
  for (const name of [/graded distressed/i, /exit first/i, /past Week 13/i, /covenants are breached/i]) {
    await dialog.getByRole("button", { name }).waitFor();
  }
  await dialog.getByRole("button", { name: /Summarize the current turnaround impact/i }).click();
  await dialog.locator('[role=log][aria-busy=true]').waitFor();
  const partial = await log.innerText();
  await dialog.locator('[role=log][aria-busy=false]').waitFor();
  const answer = await log.innerText();
  assert.ok(answer.length > partial.length, "Expected a progressively streamed answer");
  assert.match(answer, /\[Source: [^\]]+\]/);
  for (const value of [preset.after, preset.closing, preset.exits]) assert.ok(answer.includes(amount(value)), answer);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

async function download(page, label, format) {
  const [file, response] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse(r => r.url() === baseURL + "/api/export/" + format),
    button(page, label).click(),
  ]);
  assert.equal(response.request().method(), "POST");
  assert.equal(response.status(), 200);
  assert.equal(await file.failure(), null);
  return readFile(await file.path());
}

async function dossier(page, preset) {
  await page.getByRole("link", { name: /View Board Dossier/i }).click();
  await page.waitForURL("**/dossier");
  await page.locator("main").getByText(preset.company, { exact: false }).first().waitFor();
  const bytes = await download(page, "Download PDF", "pdf");
  const { totalPages, text } = await extractText(Uint8Array.from(bytes), { mergePages: true });
  assert.ok(totalPages >= 8, "Expected at least one page for each section");
  for (const value of [preset.company, "Beyond 13 weeks", "CURED", amount(preset.after), amount(preset.closing), amount(preset.exits)]) {
    assert.ok(text.replace(/\s+/g, " ").includes(value), "Missing PDF value " + value);
  }
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await download(page, "Export Excel", "excel"));
  assert.equal(book.worksheets.length, 8);
  const [health, survival, projects, debt] = book.worksheets;
  assert.ok(health.getCell("A3").text.includes(preset.company));
  assert.equal(health.getCell("A6").value, preset.projected);
  assert.equal(survival.getCell("G22").value, preset.closing);
  assert.equal(projects.getCell("E6").value, preset.exits);
  assert.equal(debt.getCell("E10").value, preset.after);
  assert.equal(debt.getCell("E13").value, 0);
}

async function exercise(page, other, preset) {
  await checkStatus(page, preset, false);
  const panel = page.locator('[data-instrument="health"]');
  const faders = panel.locator("[data-pillar]");
  const cards = panel.locator("article button");
  const positions = () => faders.evaluateAll(nodes => nodes.map(n => Number(n.dataset.position)));
  await panel.waitFor();
  assert.equal(await panel.locator("canvas").count(), 0);
  assert.equal(await faders.count(), 6);
  const crisis = await positions();
  const details = panel.getByRole("region", {name: "Pillar telemetry"});
  for (let i = 0; i < 6; i++) {
    const fader = faders.nth(i);
    const card = cards.nth(i);
    await fader.press(i % 2 ? "Space" : "Enter");
    await details.getByRole("link", {name: /Open 0[234]/}).waitFor();
    assert.equal(await card.getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByLabel("Filter ratios").inputValue(), await fader.getAttribute("data-pillar"));
    await card.click();
    assert.equal(await fader.getAttribute("aria-pressed"), "false");
  }
  await cards.last().click();
  await details.getByText("Annual debt service").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByLabel("Filter ratios").inputValue(), "all");
  await panel.evaluate(el => new MutationObserver(() => {
    if (el.dataset.sweeping === "true") el.dataset.observedSweep = "yes";
  }).observe(el, {attributes:true, attributeFilter:["data-sweeping"]}));
  await button(rail(page), "Simulate Turnaround").click();
  await checkStatus(page, preset, true);
  await button(rail(page), "Turnaround Active").waitFor();
  await page.locator('[data-observed-sweep="yes"][data-sweeping="false"]').waitFor();
  assert.notDeepEqual(await positions(), crisis, "Faders did not respond to the rescue");

  await page.getByRole("link", { name: /Cure Covenants/i }).click();
  await page.waitForURL("**/debt");
  const level = await instrument(page, "debt", true);
  await button(rail(page), "Reset").click();
  await checkStatus(page, preset, false);
  assert.ok(!level.equals(await instrument(page, "debt", false)), "Debt balance did not move");
  await page.waitForFunction(key => localStorage.getItem(key) === null, overlayKey(preset));
  await button(rail(page), "Simulate Turnaround").click();
  await checkStatus(page, preset, true);
  await page.waitForFunction(key => !!localStorage.getItem(key), overlayKey(preset));

  if (preset === cases[0]) {
    await button(page, "Save Scenario").click();
    await page.getByLabel("Scenario name").fill("Local rescue");
    await button(page.getByRole("dialog"), "Save Scenario").click();
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.savedScenarios[0]?.name === "Local rescue", overlayKey(preset));
  }
  await page.reload();
  await checkStatus(page, preset, true);
  await checkStatus(other, cases[0], false);
  assert.equal(await other.evaluate(key => localStorage.getItem(key), overlayKey(preset)), null);

  await ask(page, preset);
  await dossier(page, preset);
  if (preset === cases[0]) assert.ok((await page.getByLabel("Debt scenario").textContent()).includes("Local rescue"));
  console.log("PASS", preset.id, "datum rail, debt balance, mission, persistence, Co-Pilot and both exports");
  await rail(page).locator('a[href="/radar"]').click();
  await page.waitForURL("**/radar");
}

async function conversation(page) {
  const trends = page.locator("#trends");
  assert.deepEqual((await trends.locator("thead th").allInnerTexts()).slice(1, 4), ["FY23", "FY24", "FY25"]);
  assert.equal(await trends.locator("[data-pattern]").count(), 4);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  const ask = async question => {
    await dialog.getByLabel("Question for Co-Pilot").fill(question);
    await page.keyboard.press("Enter");
    await dialog.locator('[role=log][aria-busy=false]').waitFor();
    return dialog.locator("article").last().innerText();
  };
  await ask("Which loan is causing the most pressure?");
  assert.match(await ask("What if we extend that loan by 24 months?"), /Western Mobility Finance/);
  await dialog.getByRole("button", { name: /Apply these terms in 04 DEBT LAB/ }).click();
  await page.waitForURL("**/debt");
  assert.equal(await page.getByRole("slider", { name: "Tenure extension", exact: true }).getAttribute("aria-valuenow"), "24");
  await page.keyboard.press("Control+k");
  assert.equal(await dialog.locator("article").count(), 4, "Applying terms must keep the conversation");
  await dialog.getByText("Before your latest control changes").first().waitFor();
  assert.match(await ask("Compare that with selling an underperforming project"), /Exit Urban Charging Hubs/);
  await dialog.getByRole("link", { name: "Loan Ledger", exact: true }).last().click();
  await page.waitForURL("**/debt#debt-ledger");
  await button(rail(page), "Reset").click();
  await page.locator('.rail a[href="/radar"]').click();
  await page.waitForURL("**/radar");
  console.log("PASS historical trends, follow-up questions and Debt Lab handoff");
}

async function mobile(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "Dark mode").click();
  await page.locator('html[data-theme="dark"]').waitFor();
  await choose(page, cases[1]);
  await button(page, "Open modules").click();
  await button(page.locator(".mobile-board"), "Simulate Turnaround").click();
  await page.locator(".mobile-board").waitFor({ state: "hidden" });
  await checkStatus(page, cases[1], true);
  await page.getByRole("link", { name: /Survive 13 Weeks/i }).click();
  await page.waitForURL("**/survival");
  assert.equal(await page.getByRole("slider", { name: "AR tightening", exact: true }).getAttribute("aria-valuenow"), "28");
  await page.getByRole("link", { name: /Cut Bleeding Capital/i }).click();
  await page.waitForURL("**/capital");
  const choice = page.getByRole("group", { name: "Direct Fulfilment Depots decision" });
  await choice.waitFor();
  assert.equal(await choice.getByRole("button", { name: /^exit$/i }).getAttribute("aria-pressed"), "true");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  console.log("PASS mobile dark navigation and controls");
}

const initial = await databaseHash();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await visitor(browser);
  const other = await visitor(browser);
  for (const preset of cases) {
    if (preset !== cases[0]) await choose(page, preset);
    await exercise(page, other, preset);
  }
  // Reset one preset without erasing another or leaking changes to the second browser.
  await choose(page, cases[0]);
  await checkStatus(page, cases[0], true);
  await button(page, "Dismiss rescue mission").click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.missionDismissed, overlayKey(cases[0]));
  await page.reload();
  await button(rail(page), "Turnaround Active").waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Rescue Mission" }).count(), 0);
  await button(rail(page), "Reset").click();
  await checkStatus(page, cases[0], false);
  await choose(page, cases[1]);
  await checkStatus(page, cases[1], true);
  await conversation(other);
  await mobile(other);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  assert.equal(await databaseHash(), initial, "The server profile changed during sandbox activity");
}
console.log("PASS browser isolation, server data integrity and console checks");
