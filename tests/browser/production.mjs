// Opt-in live Neon check. Only synthetic accounts created here are removed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { chromium } from "playwright-core";

config({ path: ".env.local", quiet: true });
const baseURL = "http://localhost:3000";
assert.equal(new URL(process.env.BETTER_AUTH_URL).origin, baseURL);
const sql = neon(process.env.DATABASE_URL);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const password = randomUUID();
const name = "Parity QA " + randomUUID();
const emails = [];
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const csv = {
  name: "loan.csv", mimeType: "text/csv",
  buffer: Buffer.from("lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nFixture Bank,45,10.25,0.65,2029-04-30,yes,Equipment"),
};
async function signUp(page) {
  const email = "parity-qa-" + randomUUID() + "@example.com";
  emails.push(email);
  await page.goto("/signup");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.locator("input[name=password]").fill(password);
  await page.locator("input[name=confirm]").fill(password);
  const response = page.waitForResponse("**/api/auth/sign-up/email");
  await button(page, "Create account").click();
  const signed = await response;
  assert.ok(signed.ok(), "Signup HTTP " + signed.status() + " " + (signed.ok() ? "" : (await signed.json()).code));
  await page.waitForURL("**/data");
  await page.locator(".rail").getByText(email).waitFor();
  const [record] = await sql`select id from "user" where email = ${email} and name = ${name}`;
  assert.ok(record);
  return record.id;
}
async function verifyPreview(page) {
  const csv = {
    name: "ledger.csv", mimeType: "text/csv",
    buffer: Buffer.from("lenderName,principalOutstanding,interestRatePct,monthlyRepayment,maturityDate,isSecured,collateralDesc\nAlpha Bank,45,10.25,0.65,2029-04-30,yes,Equipment"),
  };

  await page.route("**/api/upload", route => route.fulfill({ json: { records: [{ kind: "loan", fields: { lenderName: { value: {} } } }] } }), { times: 1 });
  await page.locator("input[type=file]").setInputFiles(csv);
  const preview = button(page, "Preview document");
  await preview.click();
  await page.getByRole("status").filter({ hasText: /retry/i }).waitFor();
  const response = page.waitForResponse("**/api/upload");
  await preview.click();
  assert.equal((await response).status(), 200);
  await page.getByText("Alpha Bank", { exact: true }).waitFor();
  await button(page, "Clear preview").click();
  assert.equal(await page.getByText("Alpha Bank", { exact: true }).count(), 0);
  assert.equal(await page.getByText(/Preview ready/).count(), 0);
}

// Controlled extraction for the synthetic statements. No model or external
// document service is used. The actual review, cash schedule and save use the UI.
async function completeWorkspace(page, owner, id) {
  const { repositoryFor } = await import("../../src/db/repository.ts");
  const { rowKeys } = await import("../../src/lib/drafts.ts");
  const { gensolDemo } = await import("../../src/fixtures/gensol.ts");
  const { createElement: h } = await import("react");
  const { Document, Page, Text, renderToBuffer } = await import("@react-pdf/renderer");
  const pages = [];
  const records = gensolDemo.financialStatements.map(row => {
    const kind = row.statementType;
    const values = { ...row, ...row.lineItemsJson, totalDebt: "45.00" };
    const fields = Object.fromEntries(rowKeys(kind).map(key => {
      const value = String(values[key]);
      const sourceExcerpt = key + " " + value;
      return [key, { value, confidence: "high", sourceExcerpt, location: "Page " + (pages.length + 1) }];
    }));
    pages.push(h(Page, { key: kind }, h(Text, {}, Object.values(fields).map(cell => cell.sourceExcerpt).join("\n"))));
    return { kind, fields };
  });
  const bytes = await renderToBuffer(h(Document, {}, ...pages));
  const repo = repositoryFor(owner, id);
  await repo.importDocument(id, { fileName: "statements.pdf", format: "pdf", bytes }, {
    extraction: { records, raw: { records }, evidence: { unreadablePages: [] } },
  });
  await page.reload();
  await button(page, "Confirm & Lock to Financial Profile").click();
  await page.getByText(/statements.pdf confirmed/).waitFor();
  await page.getByText("Set up the 13-week cash schedule").click();
  for (const days of ["AR", "Inventory", "AP"]) await page.getByLabel(days + " days", { exact: true }).fill("20");
  for (let week = 1; week <= 13; week++) {
    for (const [label, amount] of [["Receipts", "5"], ["Operating outflows", "4"], ["Debt service", "0.65"]]) {
      await page.getByLabel(label + " week " + week, { exact: true }).fill(amount);
    }
  }
  await button(page, "Confirm cash schedule").click();
  await page.locator(".flight-strip .verified").filter({ hasText: "Verified" }).waitFor();
  await page.goto("/debt");
  await button(page, "Save Scenario").click();
  await page.getByLabel("Scenario name").fill("Owned proposal");
  await button(page.getByRole("dialog"), "Save Scenario").click();
  await page.getByLabel("Load saved scenario").waitFor();
  const [result] = await sql`select count(*) as n from scenarios where company_id=${id}`;
  assert.equal(result.n, "1");
  assert.equal((await page.request.get("/api/export/excel")).status(), 200);
  console.log("PASS private statements, 13-week forecast, debt save and authenticated export");
}

async function visitor() {
  const page = await browser.newPage({ baseURL, reducedMotion: "reduce" });
  page.setDefaultTimeout(18000);
  page.on("pageerror", err => errors.push(err.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("response", r => { if (r.status() >= 400) console.log("HTTP", r.status(), new URL(r.url()).pathname); });
  return page;
}

try {
  const a = await visitor();
  const health = await (await a.request.get("/api/health")).json();
  assert.equal(health.db, "connected");
  await a.goto("/");
  await button(a, "Launch Sandbox").click();
  await a.waitForURL("**/radar");
  await button(a, "Active company").click();
  await a.getByRole("menuitem", { name: /Upload Your Own Company/i }).click();
  await a.getByText("Sign in to upload your own company").waitFor();
  assert.equal(await a.locator("input[type=file]").count(), 0);
  assert.equal((await a.request.post("/api/upload", { multipart: { file: csv } })).status(), 401);
  console.log("PASS Neon health and anonymous boundary");
  const owner = await signUp(a);
  console.log("PASS signup, active session and Neon user");
  await verifyPreview(a);
  console.log("PASS signed-in preview failure and retry");
  const setup = a.locator("#private-company");
  await setup.getByLabel("Company name").fill(name);
  await setup.getByLabel("Industry").fill("Solar");
  await button(setup, "Create company").click();
  await button(a, "Save profile").waitFor();
  const [company] = await sql`select id from companies where user_id = ${owner} and name = ${name}`;
  assert.equal(await a.getByLabel("Active company").inputValue(), company.id);
  console.log("PASS private company created in Neon");
  await a.getByRole("textbox", { name: "Industry", exact: true }).fill("Clean power");
  await button(a, "Save profile").click();
  await a.getByText("Profile saved").waitFor();
  await a.locator("input[type=file]").setInputFiles(csv);
  const uploaded = a.waitForResponse("**/api/upload");
  await button(a, "Import for review").click();
  assert.equal((await uploaded).status(), 200);
  const confirm = button(a, "Confirm & Lock to Financial Profile");
  await confirm.waitFor();
  const [draft] = await sql`select is_verified from loans where company_id=${company.id}`;
  assert.equal(draft.is_verified, false);
  await confirm.click();
  await a.getByText(/loan.csv confirmed/).waitFor();
  const [loan] = await sql`select is_verified, principal_outstanding from loans where company_id=${company.id}`;
  assert.equal(loan.is_verified, true);
  assert.equal(loan.principal_outstanding, "45.00");
  const [evidence] = await sql`select d.extraction_status, o.content_base64 from uploaded_documents d join document_originals o on o.document_id=d.id where d.company_id=${company.id}`;
  assert.equal(evidence.extraction_status, "verified");
  assert.ok(Buffer.from(evidence.content_base64,"base64").equals(csv.buffer));
  console.log("PASS profile write, CSV draft, confirmation and original file");
  await completeWorkspace(a, owner, company.id);
  const b = await visitor();
  await signUp(b);
  await b.context().addCookies([{ name: "helios-company", value: company.id, url: baseURL }]);
  await b.goto("/data");
  assert.equal(await b.getByText(name, { exact: true }).count(), 0);
  assert.equal(await button(b, "Save profile").count(), 0);
  const forbidden = await b.request.post("/api/upload", { multipart: { companyId: company.id, file: csv } });
  assert.equal(forbidden.status(), 403);
  assert.equal((await b.request.get("/api/export/excel")).status(), 409);
  console.log("PASS second account cannot load, write or export the first company's data");
  await button(a.locator(".rail"), "Sign out").click();
  await a.waitForURL("**/radar");
  assert.equal((await a.request.post("/api/upload", { multipart: { file: csv } })).status(), 401);
  await a.goto("/login");
  await a.getByLabel("Email", { exact:true }).fill(emails[0]);
  await a.locator("input[name=password]").fill(password);
  await button(a, "Sign in").click();
  await a.waitForURL("**/data");
  await button(a, "Save profile").waitFor();
  assert.equal(await a.getByRole("textbox", { name: "Industry", exact: true }).inputValue(), "Clean power");
  assert.deepEqual(errors, []);
  console.log("PASS sign-out revocation, sign-in and persistence");
} finally {
  await browser.close();
  for (const email of emails) {
    await sql`delete from "user" where email = ${email} and name = ${name}`;
  }
  console.log("Cleaned up generated accounts");
}
