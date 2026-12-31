// Uses fresh contexts and intercepts the connection test. No credential leaves Chrome.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ channel: "chrome", headless: true });
const target = process.env.PARITY_URL || "http://localhost:3000";
const context = await browser.newContext({ baseURL: target, viewport: {width: 1366, height: 768} });
const errors = [];
context.setDefaultTimeout(12000);
context.on("page", page => {
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" || /hydration/i.test(message.text())) errors.push(message.text()); });
});
const button = (page, name) => page.getByRole("button", { name, exact: true });
const slot = "parity:byok:anon";
try {
  const home = await context.newPage();
  await home.goto("/");
  await home.locator("#parity-intro").waitFor({state:"detached"});
  const data = await context.newPage();
  await data.goto("/data");
  await button(data, "Add your own API key (BYOK)").waitFor();
  let checked = false;
  await home.route("**/api/ai/test", async route => {
    const request = route.request();
    const headers = request.headers();
    checked = request.method() === "POST" && headers["x-ai-provider"] === "gemini"
      && headers["x-ai-api-key"] === "sample-token" && headers["x-ai-model"] === "gemini-2.5-flash"
      && !request.postData() && !request.url().includes("sample-token");
    await route.fulfill({ json: { ok: true, message: "Verified test model" } });
  });
  await button(home, "AI Key (BYOK)").click();
  const provider = home.getByRole("combobox", {name:"Provider",exact:true});
  const key = home.getByLabel("API key", {exact:true});
  const model = home.getByLabel("Model", {exact:true});
  await provider.selectOption("gemini");
  assert.equal(await model.inputValue(),"gemini-2.5-flash");
  assert.equal(await key.getAttribute("type"), "password");
  await key.fill(" 'sample-token' ");
  await button(home,"Show API key").click();
  assert.equal(await key.getAttribute("type"), "text");
  await button(home,"Test Connection").click();
  await home.getByText("Verified test model").waitFor();
  assert.ok(checked);
  assert.equal(await home.evaluate(k => localStorage.getItem(k), slot),null);
  await provider.selectOption("openai");
  assert.equal(await key.inputValue(), "");
  assert.equal(await model.inputValue(), "gpt-4o-mini");
  assert.equal(await home.getByText("Verified test model").count(),0);
  await key.fill("sample-token");
  await button(home,"Save").click();
  await button(home,"BYOK · OpenAI").waitFor();
  await button(data,"BYOK · OpenAI").waitFor();
  console.log("PASS unsaved test, provider switch, masked key, same-tab and cross-tab status");
  await home.getByText("Kova Consumer Goods",{exact:true}).click();
  await button(home,"Launch Sandbox").click();
  await home.waitForURL("**/radar");
  await button(home,"Active company").filter({hasText:"Kova Consumer Goods"}).waitFor();
  await button(home,"Help").click();
  await button(home,"Configure AI Key (BYOK)").click();
  await button(home,"Clear Key").click();
  await button(data,"Add your own API key (BYOK)").waitFor();
  await home.keyboard.press("Escape");
  await home.getByRole("dialog").waitFor({state:"hidden"});
  await home.keyboard.press("Control+k");
  await button(home,"AI Key (BYOK)").click();
  await button(home,"Close API key settings").click();
  await button(home,"Close Co-Pilot").click();
  await button(home,"Help").click();
  await button(home,"Close guide").waitFor();
  await home.locator('.veil[data-state="open"]').click({position:{x:8,y:240}});
  await home.getByRole("dialog").waitFor({state:"hidden"});
  await button(home,"Help").click();
  await home.getByRole("link",{name:"Back to Welcome Screen"}).click();
  await home.waitForURL(target + "/");
  await home.getByRole("link",{name:"Skip to Radar"}).click();
  await home.waitForURL("**/radar");
  console.log("PASS demo launch, guide, modal nesting, clear, Escape, backdrop and navigation");
  await home.goto("/");
  for (const [width,height] of [[1366,768],[390,844],[320,568]]) {
    await home.setViewportSize({width,height});
    const box=await home.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]);
    assert.ok(box[0]<=width+1, "Unexpected overflow at "+width);
    if(width===1366) assert.ok(box[1]<=height+1, "Desktop height "+box[1]);
  }
  assert.deepEqual(errors, []);
  console.log("PASS responsive welcome and console checks");
} finally { await browser.close(); }
