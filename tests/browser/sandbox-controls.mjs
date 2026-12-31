// Run against the local production server with node tests/browser/sandbox-controls.mjs.
// Public demo interactions only. Never send a POST or contact an AI provider.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.env.PARITY_URL || "http://localhost:3000";
const prefix = "parity:sandbox:v1:";
const plans = [
  { id: "sample-ev", name: "Sample EV", cash: [25, 0, 0], close: "86.20", rate: 600, months: 60,
    exits: ["Urban Charging Hubs", "Battery Assembly Pilot"], freed: "₹109.50", debt: "₹1,190.50", grade: "D" },
  { id: "kova-consumer", name: "Kova Consumer", cash: [28, 14, 7], close: "40.16", rate: 250, months: 36,
    exits: ["Direct Fulfilment Depots"], freed: "₹45.00", debt: "₹175.00", grade: "C" },
  { id: "verve-precision", name: "Verve Precision", cash: [6, 4, 0], close: "22.88", rate: 0, months: 0,
    exits: ["Die Casting Plant", "Forging Plant"], freed: "₹285.00", debt: "₹315.00", grade: "B" },
];

const errors = [];
const button = (root, name) => root.getByRole("button", { name, exact: true });
const numberField = (page, name) => page.getByLabel(name + " exact value", { exact: true });
const kpis = page => page.locator(".kpi-value").allTextContents();
const reset = page => button(page.locator(".rail"), "Reset").click();
const storage = (page, id) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), prefix + id);

async function visitor(browser) {
  const context = await browser.newContext({
    baseURL: origin, reducedMotion: "reduce", serviceWorkers: "block", viewport: { width: 1280, height: 900 },
  });
  context.setDefaultTimeout(12000);
  await context.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin && !url.pathname.startsWith("/api/") && ["GET", "HEAD"].includes(req.method())) {
      return route.continue();
    }
    errors.push("Unexpected request " + req.method() + " " + url.pathname);
    return route.abort();
  });
  context.on("page", page => {
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.status() + " " + new URL(response.url()).pathname);
    });
  });
  return context;
}

async function open(context, route = "radar") {
  const page = await context.newPage();
  assert.equal((await page.goto("/" + route)).status(), 200);
  await page.locator("main h1").waitFor();
  if (route === "radar") await page.locator('[data-instrument="health"][data-sweeping="false"]').waitFor();
  if (route === "debt") await page.locator('[data-fallback="debt"]').waitFor();
  return page;
}

async function navigate(page, route) {
  await page.locator('.rail a[href="/' + route + '"]').click();
  await page.waitForURL("**/" + route);
  await page.locator("main h1").waitFor();
}

async function choose(page, plan) {
  await button(page, "Active company").click();
  await page.getByRole("menuitem").filter({ hasText: plan.name }).click();
  assert.ok((await button(page, "Active company").textContent()).includes(plan.name));
}

async function mission(page, expected) {
  const bar = page.getByRole("navigation", { name: "Rescue Mission" });
  await bar.getByRole("status").filter({ hasText: expected + " / 3" }).waitFor();
  assert.equal(await bar.locator("[data-done=true]").count(), expected);
  assert.equal(await bar.getByRole("link", { name: "View Board Dossier" }).isVisible(), expected === 3);
}

async function input(page, label, n) {
  const field = numberField(page, label);
  await field.fill(String(n));
  await field.press("Enter");
  assert.equal(await field.inputValue(), String(n), label);
  assert.equal(await page.getByRole("slider", { name: label, exact: true }).getAttribute("aria-valuenow"), String(n));
}

async function decide(page, name, decision) {
  const group = page.getByRole("group", { name: name + " decision", exact: true });
  const choice = group.getByRole("button", { name: new RegExp("^" + decision + "$", "i") });
  await choice.click();
  assert.equal(await choice.getAttribute("aria-pressed"), "true", name);
}

async function save(page, name) {
  await button(page, "Save Scenario").click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Scenario name");
  await field.fill("   ");
  assert.equal(await button(dialog, "Save Scenario").isDisabled(), true);
  await field.fill(" " + name + " ");
  await button(dialog, "Save Scenario").click();
  await dialog.waitFor({ state: "hidden" });
  const load = page.getByLabel("Load saved scenario");
  await load.waitFor();
  assert.equal(await load.locator("option").nth(1).textContent(), name);
}

async function crossTab(browser) {
  const context = await visitor(browser);
  const isolated = await visitor(browser);
  try {
    const first = await open(context, "debt");
    const second = await open(context, "debt");
    const outsider = await open(isolated, "debt");
    const initial = await kpis(first);
    await input(first, "Rate cut", 300);
    await second.locator('[role=slider][aria-valuenow="300"]').waitFor();
    assert.deepEqual(await kpis(second), await kpis(first));
    assert.notDeepEqual(await kpis(first), initial);
    assert.deepEqual(await kpis(outsider), initial);
    assert.equal(await storage(outsider, plans[0].id), null);
    await save(second, "From the second tab");
    await first.getByLabel("Load saved scenario").waitFor();
    await button(first, "Dismiss rescue mission").click();
    await second.locator(".mission-bar").waitFor({ state: "detached" });
    await reset(first);
    await mission(second, 0);
    await second.getByLabel("Load saved scenario").waitFor({ state: "detached" });
    assert.deepEqual(await kpis(second), initial);
    assert.equal(await storage(second, plans[0].id), null);
    const staleConfirmations = await second.getByText(/Saved .*From the second tab/).count();

    // A focused exact-value input must not disagree with the slider after a remote reset.
    const field = numberField(second, "Rate cut");
    await field.fill("300");
    await first.locator('[role=slider][aria-valuenow="300"]').waitFor();
    await reset(first);
    const slider = second.getByRole("slider", { name: "Rate cut", exact: true });
    await slider.and(second.locator('[aria-valuenow="0"]')).waitFor();
    assert.deepEqual({ staleConfirmations, field: await field.inputValue() },
      { staleConfirmations: 0, field: "0" }, "A cross-tab reset left stale UI in the second tab");

    // A browser-wide clear must also release an open dialog in this context.
    await button(second, "Dismiss rescue mission").click();
    await first.locator(".mission-bar").waitFor({ state: "detached" });
    await button(second, "Save Scenario").click();
    const dialog = second.getByRole("dialog");
    await dialog.getByLabel("Scenario name").fill("Unsaved draft");
    await first.evaluate(() => localStorage.clear());
    await dialog.waitFor({ state: "detached" });
    await mission(second, 0);
  } finally {
    await context.close();
    await isolated.close();
  }
}

async function manual(browser, plan) {
  const context = await visitor(browser);
  try {
    const page = await open(context);
    if (plan !== plans[0]) await choose(page, plan);
    await mission(page, 0);
    await navigate(page, "data");
    await page.getByText(/Sandbox Co-Pilot active/).waitFor();
    await navigate(page, "survival");
    const revenue = numberField(page, "Revenue drop");
    const initial = await kpis(page);
    await input(page, "AR delay", 91);
    assert.notDeepEqual(await kpis(page), initial);
    await button(page.locator("main"), "Reset").click();
    assert.deepEqual(await kpis(page), initial);
    for (const drop of ["100", "39", "80", "0"]) await revenue.fill(drop);
    await revenue.press("Enter");
    assert.equal(await revenue.inputValue(), "0");
    await input(page, "AR tightening", plan.cash[0]);
    await input(page, "Inventory cut", plan.cash[1]);
    await input(page, "AP stretch", plan.cash[2]);
    const weeks = page.locator("tbody tr");
    assert.equal(await weeks.count(), 13);
    assert.equal(await weeks.last().locator("td").last().innerText(), plan.close);
    await mission(page, 1);

    await navigate(page, "capital");
    const npv = page.locator("tbody tr").first().locator("td").nth(2);
    const baselineNpv = await npv.textContent();
    await input(page, "Cost of capital (WACC)", 29.75);
    assert.notEqual(await npv.textContent(), baselineNpv);
    await button(page, "Reset WACC to 12%").click();
    assert.equal(await npv.textContent(), baselineNpv);
    const counts = await kpis(page);
    for (const [label, count] of [["Performing", counts[1]], ["Underperforming", counts[2]]]) {
      await page.getByRole("tab", { name: label, exact: true }).click();
      assert.equal(await page.getByRole("group", { name: / decision$/ }).count(), Number(count));
    }
    await page.getByRole("tab", { name: "All", exact: true }).click();
    for (const project of plan.exits) await decide(page, project, "exit");
    assert.equal((await kpis(page))[3], plan.freed);
    await mission(page, 2);
    await navigate(page, "debt");
    const apply = page.getByRole("switch", { name: /Apply freed cash/ });
    const before = await kpis(page);
    const rate = numberField(page, "Rate cut");
    for (const invalid of ["-25", "601", "17", ""]) {
      await rate.fill(invalid);
      await rate.press("Enter");
      assert.equal(await rate.inputValue(), "0");
      assert.deepEqual(await kpis(page), before);
    }
    await apply.click();
    await input(page, "Rate cut", plan.rate);
    await input(page, "Tenure extension", plan.months);
    await mission(page, 3);
    const after = await kpis(page);
    assert.equal(after[0], plan.debt);
    assert.equal(after[3], "0");
    assert.equal(await page.locator(".telemetry .grade-chip").innerText(), plan.grade);
    assert.equal(await page.locator("tfoot tr td").nth(3).textContent(), plan.freed);
    await page.getByRole("tab", { name: "Covenant Breach Monitor" }).click();
    assert.equal(await page.getByText("Cured", { exact: true }).count(), Number(before[3]));
    await save(page, plan.id);
    await button(page.locator("main"), "Reset").click();
    await mission(page, 2);
    assert.deepEqual(await kpis(page), before);

    // Previewing the saved terms in the dossier must leave live controls alone.
    await navigate(page, "dossier");
    await page.getByLabel("Debt scenario").selectOption({ label: plan.id });
    const impact = page.getByRole("region", { name: "Portfolio impact" });
    assert.equal(await impact.locator("tbody tr").first().locator("td").last().innerText(), plan.debt.slice(1));
    await navigate(page, "debt");
    assert.deepEqual(await kpis(page), before);
    const load = page.getByLabel("Load saved scenario");
    await load.selectOption({ label: plan.id });
    await mission(page, 3);
    assert.deepEqual(await kpis(page), after);
    await page.reload();
    await mission(page, 3);
    assert.deepEqual(await kpis(page), after);

    // Remove all exits. Restoring the saved scenario must never recreate the paydown.
    await navigate(page, "capital");
    for (const project of plan.exits) await decide(page, project, "review");
    assert.equal((await kpis(page))[3], "₹0.00");
    await navigate(page, "debt");
    await load.selectOption({ label: plan.id });
    await page.getByText(/without paydown/).waitFor();
    assert.equal(await apply.isDisabled(), true);
    assert.equal(await apply.getAttribute("aria-checked"), "false");
    assert.equal((await kpis(page))[0], before[0]);
    assert.equal((await storage(page, plan.id)).debtControls.applyFreedCash, false);
    await reset(page);
    await mission(page, 0);
    assert.equal(await load.count(), 0);
    assert.equal(await storage(page, plan.id), null);
    assert.deepEqual(await kpis(page), before);
  } finally {
    await context.close();
  }
}

/** Proposals and lender terms are assumptions. They stay in this browser and leave the mission alone. */
async function planning(browser) {
  const context = await visitor(browser);
  try {
    const page = await open(context, "capital");
    const plan = page.locator("#allocation");
    const totals = () => plan.locator("dl").first().innerText();
    const approved = () => plan.locator("tbody[data-action=approve] > tr:not([id]) td:first-child").allInnerTexts();
    const amount = async (label, value) => {
      await page.getByLabel(label, { exact: true }).fill(value);
      await page.getByLabel(label, { exact: true }).press("Enter");
    };
    await button(page, "Add sample proposals").click();
    assert.deepEqual(await approved(), ["Process Automation (Sample)", "Rooftop Solar (Sample)", "Regional Service Hub (Sample)"]);
    const first = await totals();
    assert.match(first, /13\.70[\s\S]*3\.70/);
    await amount("Available investment budget", "7");
    assert.deepEqual(await approved(), ["Regional Service Hub (Sample)"]);
    await amount("Available investment budget", "7 crore");
    assert.equal(await page.getByLabel("Available investment budget", { exact: true }).inputValue(), "7", "Text that is not an amount must not be applied");
    await amount("Available investment budget", "");
    assert.equal(await totals(), first);
    await amount("Minimum cash reserve", "12");
    assert.match(await page.locator("main").innerText(), /Available for proposals\s*₹6\.50 Cr/);
    await amount("Minimum cash reserve", "0");
    await input(page, "Maximum risk score", 9);
    assert.equal(await plan.getByText(/above your limit/).count(), 0);
    await input(page, "Maximum risk score", 7);

    await button(plan, "Add proposal").click();
    const dialog = page.getByRole("dialog");
    await button(dialog, "Add proposal").click();
    await dialog.getByText("Check the marked fields.").waitFor();
    await dialog.getByLabel("Project name").fill("Loss Maker");
    await dialog.getByLabel("Initial capex").fill("3");
    await dialog.getByLabel("Operating life").fill("3");
    await dialog.getByLabel("Year 1", { exact: true }).fill("0.5");
    await button(dialog, "Copy the first year to every year").click();
    assert.match(await dialog.getByLabel("Projected return").innerText(), /Payback\s*Not within its life/);
    await button(dialog, "Add proposal").click();
    await dialog.waitFor({ state: "hidden" });
    await plan.locator("tbody[data-action=defer]").getByText("It adds no value at a discount rate of 12.00%.").first().waitFor();
    assert.equal(await totals(), first, "A proposal without value must not change the plan");
    await mission(page, 0);
    await page.reload();
    await plan.getByText("Loss Maker").waitFor();
    assert.equal(await totals(), first);

    await navigate(page, "debt");
    const before = await kpis(page);
    const lenders = page.getByRole("region", { name: "Terms by lender" });
    const comparison = page.getByRole("region", { name: "Scenario comparison" });
    assert.equal(await comparison.getByText("Not set", { exact: true }).count(), 18);
    await lenders.getByRole("button", { name: /Western Mobility Finance/ }).click();
    await button(lenders, "Set its own terms").click();
    assert.deepEqual(await kpis(page), before, "Opening a lender's own terms must not change anything yet");
    await input(page, "Moratorium", 6);
    await input(page, "Extension", 24);
    await input(page, "Restructuring fee", 1);
    await page.getByText(/Relief ends after month 6/).waitFor();
    await page.getByText(/more than closing cash|Closing cash is/).waitFor();
    assert.equal(await comparison.getByText("Not set", { exact: true }).count(), 6);
    const relieved = await kpis(page);
    assert.notEqual(relieved[1], before[1]);
    await save(page, "Moratorium plan");
    await button(page.locator("main"), "Reset").click();
    assert.deepEqual(await kpis(page), before);
    await page.getByLabel("Load saved scenario").selectOption({ label: "Moratorium plan" });
    assert.deepEqual(await kpis(page), relieved);
    await navigate(page, "dossier");
    await page.getByText("24-month extension, 6-month moratorium, 1.00% fee").first().waitFor();
    await reset(page);
    assert.equal(await storage(page, "sample-ev"), null);
    await navigate(page, "capital");
    await button(page, "Add sample proposals").waitFor();
  } finally {
    await context.close();
  }
}

/** Horizon, prefill, actual weeks and the restructured schedule, then one cash claim made twice. */
async function forecasting(browser) {
  const context = await visitor(browser);
  try {
    const page = await open(context, "survival");
    const ledger = page.getByRole("region", { name: "Weekly forecast" });
    const initial = await kpis(page);
    for (const weeks of [4, 26, 52, 13]) {
      await button(page, weeks + " weeks").click();
      assert.equal(await ledger.locator("tbody tr").count(), weeks);
    }
    assert.deepEqual(await kpis(page), initial);

    await button(page, "Prefill from Verified Data").click();
    assert.equal(await ledger.locator('[data-source="historical"]').count(), 26);
    assert.equal(await ledger.locator('[data-source="contractual"]').count(), 13);
    await button(page, "Edit week 3").click();
    await page.getByLabel("Receipts", { exact: true }).fill("31");
    assert.equal(await ledger.locator('[data-source="user"]').count(), 1);
    await button(page, "Undo this week’s edits").click();
    await button(page, "Use confirmed weeks").click();
    assert.deepEqual(await kpis(page), initial);

    const actuals = page.getByRole("region", { name: "Actual vs. forecast" });
    await actuals.getByLabel("Actual Receipts").fill("25");
    await actuals.getByLabel("Actual Outflows").fill("36");
    assert.match(await actuals.getByRole("status").innerText(), /Receipts −2\.40 · Outflows \+2\.47 · Net −4\.87/);
    await actuals.getByRole("button", { name: /Close week and roll forward/ }).click();
    assert.equal((await kpis(page))[0], "₹7.50");
    assert.equal(await ledger.locator("tbody tr").count(), 13);
    await page.reload();
    await actuals.getByRole("region", { name: "Completed weeks" }).waitFor();
    assert.equal((await kpis(page))[0], "₹7.50");
    await button(actuals, "Reopen last week").click();
    assert.deepEqual(await kpis(page), initial);

    assert.ok(await button(page, "Restructured Debt Plan").isDisabled());
    await navigate(page, "debt");
    const conflict = page.getByRole("alert", { name: "Cash Allocation Conflict" });
    const lenders = page.getByRole("region", { name: "Terms by lender" });
    await lenders.getByRole("button", { name: /Horizon Bridge Credit/ }).click();
    await button(lenders, "Set its own terms").click();
    await lenders.getByLabel("Principal prepayment").fill("12");
    assert.equal(await conflict.count(), 0);
    await navigate(page, "capital");
    await button(page, "Add sample proposals").click();
    await page.getByLabel("Minimum cash reserve", { exact: true }).fill("5");
    await page.getByLabel("Available investment budget", { exact: true }).fill("7");
    // 18.50 − 12.00 − 6.80 leaves −0.30, which is 5.30 below the reserve.
    for (const route of ["capital", "debt", "radar"]) {
      await navigate(page, route);
      assert.match(await conflict.innerText(), /₹12\.00 Cr[\s\S]*₹6\.80 Cr[\s\S]*₹5\.30 Cr/, route);
    }
    const rail = page.locator('[data-instrument="health"]');
    const positions = () => rail.locator("[data-pillar]").evaluateAll(nodes => nodes.map(node => node.dataset.position));
    const combined = await positions();
    await button(rail, "Baseline").click();
    assert.notDeepEqual(await positions(), combined);
    assert.equal(await rail.getByLabel("Baseline to combined turnaround").count(), 0);
    await button(rail, "Combined").click();
    assert.deepEqual(await positions(), combined);
    assert.equal(await page.locator("#turnaround").getByText("Budgeted projects waiting for cash").count(), 1);

    await navigate(page, "survival");
    const contract = await kpis(page);
    await button(page, "Restructured Debt Plan").click();
    await page.getByText(/Prepayments and fees of ₹12\.00 Cr are paid in the week of 2025-04-01/).waitFor();
    assert.notDeepEqual(await kpis(page), contract);
    await button(page, "Contractual Debt Schedule").click();
    assert.deepEqual(await kpis(page), contract);
    await reset(page);
    assert.equal(await storage(page, "sample-ev"), null);
    assert.deepEqual(await kpis(page), initial);
  } finally {
    await context.close();
  }
}

async function storageFault(browser, kind) {
  const context = await visitor(browser);
  try {
    await context.addInitScript(({ kind, prefix, origin }) => {
      if (location.origin !== origin) return;
      if (kind === "denied") {
        Object.defineProperty(window, "localStorage", {
          get() { throw new DOMException("Denied", "SecurityError"); },
        });
      } else if (kind === "quota") {
        Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
      } else {
        localStorage.setItem(prefix + "active", "__proto__");
        localStorage.setItem(prefix + "sample-ev", "{");
        localStorage.setItem(prefix + "kova-consumer", JSON.stringify({ debtControls: { rateReductionBps: 1e12 } }));
      }
    }, { kind, prefix, origin });
    const page = await open(context);
    await navigate(page, "survival");
    await input(page, "AR tightening", 25);
    await mission(page, 1);
    if (kind !== "damaged") await page.locator(".rail").getByText(/Browser storage unavailable/).waitFor();
    await choose(page, plans[1]);
    await mission(page, 0);
    if (kind === "damaged") {
      assert.equal((await storage(page, plans[1].id)).debtControls.rateReductionBps, 1e12,
        "Repairing one overlay must not overwrite a neighboring preset");
    }
    await choose(page, plans[0]);
    await mission(page, 1);
    await reset(page);
    await mission(page, 0);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({ channel: process.env.HELIOS_BROWSER || "chrome", headless: true });
try {
  const runs = [
    ...plans.map(plan => [plan.name + " manual rescue", () => manual(browser, plan)]),
    ...["denied", "quota", "damaged"].map(kind => [kind + " storage", () => storageFault(browser, kind)]),
    ["multi-tab sync and visitor isolation", () => crossTab(browser)],
    ["capital planning and lender terms", () => planning(browser)],
    ["forecast plan, actual weeks and cash conflict", () => forecasting(browser)],
  ];
  for (const [name, run] of runs) {
    try {
      await run();
      console.log("PASS", name);
    } catch (error) {
      console.error("FAIL", name, error);
      process.exitCode = 1;
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
