import { z } from "zod";

/**
 * Answers travel as plain text so the private stream and the browser demo share one format.
 * Record names have brackets, pipes and line breaks removed before they enter an answer,
 * and links resolve only through the fixed tables below.
 */
export const modules = {
  data: ["/data", "Open 00 DATA"], radar: ["/radar", "Open 01 RADAR"], trends: ["/radar#trends", "Open Historical Trends"],
  survival: ["/survival", "Open 02 SURVIVAL"], capital: ["/capital", "Open 03 CAPITAL"], debt: ["/debt", "Open 04 DEBT LAB"],
} as const;
export type ModuleKey = keyof typeof modules;

const extend = z.strictObject({
  kind: z.literal("extend"), loan: z.uuid().optional(),
  months: z.coerce.number().int().min(0).max(60), bps: z.coerce.number().int().min(0).max(600),
});
const exit = z.strictObject({ kind: z.literal("exit"), project: z.uuid() });
const proposal = z.discriminatedUnion("kind", [extend, exit]);
export type Proposal = z.infer<typeof proposal>;

export const plain = (text: string) => text.replace(/[\r\n[\]|]+/g, " ").trim();
export const actionLine = (key: ModuleKey, reason: string) => "[Action: " + key + " | " + plain(reason) + "]";
export const sourceLine = (source: string) => "[Source: " + source.replace(/[\r\n[\]]+/g, " ").trim() + "]";
export function proposalLine(value: Proposal, label: string) {
  const query = new URLSearchParams(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  return "[Scenario: " + query + " | " + plain(label) + "]";
}

export function proposalHref(value: Proposal) {
  if (value.kind === "exit") return "/capital?project=" + value.project;
  return "/debt?" + new URLSearchParams({ ...(value.loan && { loan: value.loan }), extend: String(value.months), cut: String(value.bps) });
}

const terms = z.object({
  loan: z.uuid().optional(), extend: z.coerce.number().int().min(0).max(60).default(0), cut: z.coerce.number().int().min(0).max(600).default(0),
});
/** Read proposed Debt Lab terms from the address. Anything malformed opens the lab at its baseline. */
export function readTerms(query: Record<string, string | string[] | undefined>, loanIds: readonly string[]) {
  const parsed = terms.safeParse(query);
  if (!parsed.success) return null;
  const { loan, extend: months, cut } = parsed.data;
  if (!months && !cut || loan && !loanIds.includes(loan)) return null;
  return { loanId: loan ?? null, tenureExtensionMonths: months, rateReductionBps: cut, applyFreedCash: false };
}

// Longest prefix first. The demo cites modules by number.
const destinations: [RegExp, string, string][] = [
  [/^Historical Trends/i, "Historical Trends", "/radar#trends"],
  [/^Balance sheet/i, "Balance Sheet", "/radar#ratio-ledger"],
  [/^Income statement/i, "Income Statement", "/radar#ratio-ledger"],
  [/^Cash flow statement/i, "Cash Flow Statement", "/radar#ratio-ledger"],
  [/^Loan Ledger/i, "Loan Ledger", "/debt#debt-ledger"],
  [/^Covenants/i, "Covenants", "/debt#debt-ledger"],
  [/^(?:Cash Forecast|Survival plan)/i, "Cash Forecast", "/survival"],
  [/^Project Ledger/i, "Project Ledger", "/capital"],
  [/^01\b/, "01 Radar", "/radar#ratio-ledger"],
  [/^02\b/, "02 Survival", "/survival"],
  [/^03\b/, "03 Capital", "/capital"],
  [/^04\b/, "04 Debt Lab", "/debt"],
];
export type SourceLink = { text: string; label: string; href: string | null };
function sourceLink(text: string): SourceLink {
  const match = destinations.find(([pattern]) => pattern.test(text));
  return { text, label: match?.[1] ?? text, href: match?.[2] ?? null };
}

export type Reply = {
  lead: string;
  bullets: string[];
  actions: { key: ModuleKey; reason: string }[];
  proposals: { value: Proposal; label: string }[];
  sources: SourceLink[];
};

/** Split one answer into its parts. An unknown or partly streamed marker is dropped, never shown as a link. */
export function parseReply(text: string): Reply {
  const reply: Reply = { lead: "", bullets: [], actions: [], proposals: [], sources: [] };
  const lead: string[] = [];
  for (const line of text.split("\n")) {
    const marker = /^\[(Source|Action|Scenario): (.*?)\]?\s*$/.exec(line);
    if (!marker) {
      if (line.startsWith("• ")) reply.bullets.push(line.slice(2));
      else lead.push(line);
      continue;
    }
    const [, kind, body] = marker as unknown as [string, string, string];
    if (kind === "Source") {
      reply.sources.push(sourceLink(body));
      continue;
    }
    if (!line.trimEnd().endsWith("]")) continue;
    const [target = "", label = ""] = body.split(" | ");
    if (kind === "Action") {
      if (Object.hasOwn(modules, target)) reply.actions.push({ key: target as ModuleKey, reason: label });
    } else {
      const parsed = proposal.safeParse(Object.fromEntries(new URLSearchParams(target)));
      if (parsed.success && label) reply.proposals.push({ value: parsed.data, label });
    }
  }
  reply.lead = lead.join("\n").trim();
  return reply;
}
