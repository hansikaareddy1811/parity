import { ledgerTemplate } from "@/ai/ledger";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (kind !== "loan-ledger-template.xlsx" && kind !== "project-ledger-template.xlsx") {
    return Response.json({ error: "Template unavailable." }, { status: 404 });
  }
  const data = await ledgerTemplate(kind === "loan-ledger-template.xlsx" ? "loan" : "project");
  return new Response(data, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${kind}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
