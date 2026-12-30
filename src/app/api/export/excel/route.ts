import { download } from "@/reports/download";
import { renderWorkbook } from "@/reports/excel";

export const runtime = "nodejs";

export function GET(request: Request) {
  return download(request, "xlsx", renderWorkbook);
}

export const POST = GET;
