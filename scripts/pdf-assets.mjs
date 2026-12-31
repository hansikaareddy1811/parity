// Serve the PDF.js worker, character maps, fonts and image decoders from this origin.
// Copying from the installed package keeps them on the same version as the library.
import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, "node_modules", "pdfjs-dist");
const target = join(root, "public", "pdfjs");

await rm(target, { recursive: true, force: true, maxRetries: 3 });
await mkdir(target, { recursive: true });
await cp(join(source, "legacy", "build", "pdf.worker.min.mjs"), join(target, "pdf.worker.min.mjs"));
for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  await cp(join(source, folder), join(target, folder), { recursive: true });
}
