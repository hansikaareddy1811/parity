import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";

// On Windows, the embedded auth database stays open until the Next.js worker exits.
const folder = await mkdtemp(join(tmpdir(), "helios-regression-"));
try {
  const worker = spawn(process.execPath, ["--import", "tsx", "tests/browser/regression.mjs"], {
    env: { ...process.env, PARITY_BROWSER_FIXTURE: folder }, windowsHide: true,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let result = "";
  worker.stdout.on("data", chunk => { result += chunk; process.stdout.write(chunk); });
  const [code] = await once(worker, "close");
  if (code !== 0 || !/^[1-9]\d* passed, 0 failed\s*$/m.test(result)) process.exitCode = 1;
} finally {
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
