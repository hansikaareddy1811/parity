import { download } from "@/reports/download";
import { renderPdf } from "@/reports/pdf";

export const runtime = "nodejs";

export function GET(request: Request) {
  return download(request, "pdf", renderPdf);
}

export const POST = GET;
