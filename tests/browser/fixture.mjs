import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createLocalRepository } from "../../src/db/repository.ts";
import { createLocalStore } from "../../src/db/local-store.ts";
import { gensolDemo } from "../../src/fixtures/gensol.ts";

const model = "helios-test";
const localhost = "127.0.0.1";
async function listen(server) {
  await new Promise((ok, fail) => server.once("error", fail).listen(0, localhost, ok));
  return "http://" + localhost + ":" + server.address().port;
}

// Real SDK, deterministic loopback provider. No desktop profile, model installation or key required.
function provider(state) {
  return createServer(async (req, res) => {
    const json = body => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (state.offline) return res.writeHead(503).end();
    if (req.url === "/v1/models") return json({ data: [{ id: model }] });
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = JSON.parse(Buffer.concat(chunks));
      state.calls.push(request);
      if (request.stream) {
        const facts = JSON.parse(request.messages[0].content.split("\n").at(-1));
        const { id, template } = facts.claims[0];
        const selection = JSON.stringify({ answers: [{ id: state.wrongId ? "unknown" : id, template }] });
        const event = (content, finish_reason) => "data: " + JSON.stringify({
          id: "mocked", model, choices: [{ index: 0, delta: { content }, finish_reason }],
        }) + "\n\n";
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(event(selection.slice(0, 7), null));
        res.end(event(selection.slice(7), "stop") + "data: [DONE]\n\n");
      } else {
        const cite = (printed, page) => ({ printed, sourceExcerpt: printed, page, line: 1, confidence: "medium" });
        const content = request.messages.at(-1).content;
        const image = Array.isArray(content) && content.find(part => part.type === "image_url");
        if (image) state.images.push(image.image_url.url);
        const mapped = image ? { lines: state.transcript } : state.mapping ?? {
          is_verified: false, records: [{ kind: "cash_flow", fields: {
            unit: cite("INR crore", 1), periodLabel: cite("FY25", 1), scope: cite("Consolidated", 1),
            periodStart: null, periodEnd: null, operatingCashFlow: cite("220.00", 2), capex: null,
          } }],
        };
        json({ id: "fixture", model, created: 1, object: "chat.completion", choices: [{
          index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(mapped) },
        }] });
      }
    } catch { res.writeHead(400).end(); }
  });
}

function demo(name, slug) {
  const ids = new Map();
  const copy = structuredClone(gensolDemo);
  for (const rows of Object.values(copy)) {
    for (const row of rows) ids.set(row.id, randomUUID());
  }
  const data = JSON.parse(JSON.stringify(copy), (_, value) => ids.get(value) ?? value);
  Object.assign(data.companies[0], { name, slug });
  return data;
}

export async function withWorkspace(run) {
  const root = process.cwd();
  const parent = resolve(tmpdir());
  const folder = resolve(process.env.PARITY_BROWSER_FIXTURE || ".");
  assert.equal(dirname(folder), parent, "Launch with npm run test:browser");
  assert.ok(folder.startsWith(join(parent, "helios-regression-")));
  assert.deepEqual(await readdir(folder), []);
  const store = createLocalStore(join(folder, ".data", "db.json"));
  const repo = createLocalRepository(store);
  const alpha = demo("Test A " + randomUUID().slice(0, 8), "gensol-demo");
  const beta = demo("Test B " + randomUUID().slice(0, 8), "second-company");
  const ai = { offline: false, calls: [], images: [], transcript: [], wrongId: false };
  const mock = provider(ai);
  let app, web, browser;
  try {
    await repo.replaceDemo(alpha);
    await repo.replaceDemo(beta);
    // These journeys exercise private workspace writes. Public presets are read-only.
    await store.update(db => { for (const row of db.companies) row.isDemo = false; });
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "";
    process.env.BETTER_AUTH_SECRET = randomUUID();
    web = createServer((req, res) => app.getRequestHandler()(req, res));
    const url = await listen(web);
    process.env.BETTER_AUTH_URL = url;
    // Production disallows Ollama. Route the SDK's test requests to the loopback fixture.
    const mockURL = await listen(mock);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      const target = new URL(url instanceof Request ? url.url : url);
      if (target.origin === "https://api.groq.com") {
        return originalFetch(mockURL + target.pathname.replace(/^\/openai/, ""), init);
      }
      if (target.origin === "https://generativelanguage.googleapis.com") {
        return originalFetch(mockURL + target.pathname.replace(/^\/v1beta\/openai/, "/v1"), init);
      }
      if (target.hostname !== localhost && target.hostname !== "localhost") throw new Error("Unexpected remote request");
      return originalFetch(url, init);
    };
    process.env.AI_PROVIDER = "groq";
    process.env.AI_BASE_URL = "";
    process.env.AI_MODEL = model;
    process.env.AI_API_KEY = "fixture-only";
    const { default: next } = await import("next");
    app = next({ dev: false, dir: root, hostname: localhost });
    await app.prepare();
    // The production server resolves its private JSON file from the runtime cwd.
    process.chdir(folder);
    browser = await chromium.launch({ channel: process.env.HELIOS_BROWSER || "chrome", headless: true });
    const context = await browser.newContext({ baseURL: url, viewport: { width: 1366, height: 930 } });
    context.setDefaultTimeout(9000);
    // Sign up through the real adapter. Never run fixture setup against a configured Neon project.
    const healthCheck = await (await context.request.get("/api/health")).json();
    assert.equal(healthCheck.db, "local-fallback");
    const signup = await context.request.post("/api/auth/sign-up/email", {
      headers: { origin: url }, data: {
        name: "Local QA", email: randomUUID() + "@example.com", password: randomUUID(),
      },
    });
    assert.ok(signup.ok(), "Fixture authentication HTTP " + signup.status());
    const { user } = await signup.json();
    assert.ok(user?.id);
    await store.update(db => { for (const row of db.companies) row.userId = user.id; });
    await context.addCookies([{ name: "helios-company", value: alpha.companies[0].id, url }]);
    const errors = [];
    context.on("page", page => {
      page.on("pageerror", err => errors.push(err.message));
      page.on("response", response => {
        if (response.status() < 400 || !response.url().startsWith(url + "/")) return;
        const path = new URL(response.url()).pathname;
        if (path === "/api/export/excel" && response.status() === 409) return;
        errors.push(response.status() + " " + path);
      });
      page.on("console", msg => {
        if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource:")) errors.push(msg.text());
      });
    });
    // The random marker must match before any upload, selection or mutation.
    const first = await context.newPage();
    const response = await first.goto("/radar");
    assert.equal(response.status(), 200);
    assert.equal(await first.getByLabel("Active company").inputValue(), alpha.companies[0].id,
      "Test database was not mounted. Aborting before any writes.");
    const health = await (await context.request.get("/api/copilot")).json();
    assert.equal(health.provider, "groq");
    assert.ok(health.ok, health.message);
    await first.close();
    await run({ context, repo, ai, alpha, beta, errors });
  } finally {
    await browser?.close();
    for (const server of [web, mock]) {
      if (server?.listening) {
        server.closeAllConnections();
        await new Promise(ok => server.close(ok));
      }
    }
    await app?.close();
    process.chdir(root);
    // The launching process cleans up after SQLite releases its file handles.
  }
}
