import { ledgerCsv, ledgerTemplate } from "@/ai/ledger";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const [, ledger, format] = /^(loan|project)-ledger-template\.(xlsx|csv)$/.exec(kind) ?? [];
  if (ledger !== "loan" && ledger !== "project") {
    return Response.json({ error: "Template unavailable." }, { status: 404 });
  }
  const data = format === "csv" ? ledgerCsv(ledger) : await ledgerTemplate(ledger);
  return new Response(data, {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${kind}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
