import type { TrendMetric } from "@/engine/trends";

/**
 * Routes a natural question to the evidence that answers it. This module reads only the wording.
 * It never sees a figure, and earlier questions supply references such as "that loan", never facts.
 */
export type Subject = { id: string; name: string };
export interface Subjects {
  company: string;
  loans: Subject[];
  projects: Subject[];
  /** Verified years on file, oldest first. The last one is active. */
  years: string[];
  /** Engine rankings that a pronoun can refer to after a broad question. */
  topLoanId: string | null;
  weakestProjectId: string | null;
}

export type Direction = "up" | "down";
export type Topic =
  | { topic: "risk" | "ratios" | "projects" | "loan_pressure" }
  | { topic: "profitability"; premise: "loss" | Direction | null }
  | { topic: "debt"; premise: Direction | null }
  | { topic: "trend"; metrics: TrendMetric[]; year: string | null; premise: Direction | null }
  | { topic: "extend"; loanId: string | null; months: number; bps: number }
  | { topic: "exit"; projectId: string }
  | { topic: "compare"; projectId: string; extend: { loanId: string | null; months: number; bps: number } | null };
export type Resolution =
  | { status: "answer"; request: Topic }
  | { status: "unknown" }
  | { status: "clarify"; ask: "loan" | "terms" | "project" }
  | { status: "none"; question: string };

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/(\d),(?=\d)/g, "$1")
  .replace(/[^\p{L}\p{M}\p{N}%.&+]+/gu, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
const tokens = (text: string) => normalize(text).replace(/\./g, " ").split(" ").filter(Boolean).join(" ");

// Everyday vocabulary of a financial question. A word outside it beside "loan" or "project" is an unknown name.
const vocabulary = new Set([
  "a an the and or of in on at to for from with by as is are was were be been do does did has have had can could should would will may might must",
  "i we you it our my your their its this that these those there here us me what which who whose when where why how much many if than then so not no",
  "all any every each both either other another same single one two three four five first last next most least more less very too just only still",
  "loan loans lender lenders bank banks facility facilities debt debts credit creditor creditors borrowing borrowings term terms project projects",
  "biggest largest smallest highest lowest best worst top main major key riskiest risky costliest expensive cheapest heaviest hardest weakest strongest weak",
  "poor bad good performing underperforming nonperforming losing making loss unprofitable profitable failing struggling troubled distressed problem worrying",
  "exit sell selling sale compare extend extending refinance refinancing restructure restructuring repay reduce cut lower raise increase",
  "existing current outstanding secured unsecured verified remaining active ongoing new old long short senior total overall company companys business",
  "monthly annual interest principal repayment repayments payment payments under below above over about between against per dscr npv irr wacc roi",
  "suggest please tell show list give explain get keep going causing cause pressure and/or specific particular particularly actual actually single",
  "financial capital bad poorest negative positive low high critical urgent priority potential recommended question",
].join(" ").split(" "));

function find(text: string, rows: Subject[]) {
  let remaining = " " + tokens(text) + " ";
  const ids: string[] = [];
  const names = [...new Set(rows.map(row => tokens(row.name)))].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const name of names) {
    if (!remaining.includes(" " + name + " ")) continue;
    ids.push(...rows.filter(row => tokens(row.name) === name).map(row => row.id));
    remaining = remaining.replaceAll(" " + name + " ", " § ");
  }
  return { ids, remaining: remaining.trim() };
}

// A broad answer must never stand in for a lender or project that is not on file.
function mentionsUnknownName(question: string, remaining: string, subjects: Subjects) {
  const known = new Set([subjects.company, ...subjects.loans.map(row => row.name), ...subjects.projects.map(row => row.name)]
    .flatMap(name => tokens(name).split(" ")));
  const recognized = (word: string) => vocabulary.has(word) || /^\d/.test(word) || word === "§";
  if (/(?:^|\s)(\S+) (?:loans?|lenders?|banks?|facilit(?:y|ies)|projects?)(?= |$)/.test(remaining)) {
    for (const [, word] of remaining.matchAll(/(?:^|(?<=\s))(\S+) (?=(?:loans?|lenders?|banks?|facilit(?:y|ies)|projects?)(?: |$))/g)) {
      if (!recognized(word!)) return true;
    }
  }
  const printed = question.normalize("NFKC").match(/[\p{L}\p{M}][\p{L}\p{M}\p{N}'’-]*/gu) ?? [];
  const capitals = printed.slice(1).filter(word => /^\p{Lu}\p{Ll}/u.test(word));
  // Title case carries no information about names.
  if (capitals.length * 2 > printed.length) return false;
  return capitals.some(word => !known.has(tokens(word)) && !vocabulary.has(tokens(word)) && !commonCapitals.test(word));
}
const commonCapitals = /^(?:Co-?Pilot|Parity|Radar|Survival|Capital|Dossier|Debt|Lab|Net|Margins?|Free|Cash|Flow|Operating|Revenue|EBITDA|Equity|Ratios?|Balance|Sheet|Income|Statement|Day|Zero|Weeks?|Ledger|Forecast|Covenants?|Crores?)$/i;

const up = /\b(?:increas\w*|ris(?:e|es|en|ing)|rose|gr(?:ow\w*|ew)|climb\w*|(?:going|gone|went) up|balloon\w*|soar\w*|pil(?:ed|ing) up|higher|improv\w*|expand\w*)\b/;
const down = /\b(?:decreas\w*|fall\w*|fell|drop\w*|declin\w*|(?:going|gone|went) down|shrink\w*|shrunk|shrank|deteriorat\w*|erod\w*|squeez\w*|compress\w*|weaken\w*|worsen\w*|slip\w*|lower|reduc\w*|slow\w*)\b/;
const directionOf = (q: string): Direction | null => down.test(q) ? "down" : up.test(q) ? "up" : null;

const metricWords: [TrendMetric, RegExp][] = [
  ["revenue", /\b(?:revenues?|sales|turnover|top line)\b/],
  ["netMarginPct", /\b(?:net |profit )?margins?\b/],
  ["netIncome", /\b(?:net income|net profit|profits?|profitability|earnings|bottom line)\b/],
  ["totalDebt", /\b(?:debts?|borrowings?|indebtedness)\b/],
  ["interestExpense", /\binterest (?:expense|cost|burden|bill|charge)s?\b/],
  ["operatingCashFlow", /\b(?:operating cash(?: flow)?|ocf|cash generation|cash flows?)\b/],
  ["freeCashFlow", /\b(?:free cash(?: flow)?|fcf|cash generation|cash flows?)\b/],
  ["currentRatio", /\b(?:current ratio|liquidity)\b/],
  ["debtToEquity", /\b(?:debt to equity|leverage|gearing)\b/],
  ["dscr", /\b(?:dscr|debt service coverage|debt servicing)\b/],
  ["ebitda", /\b(?:ebitda|operating profit)\b/],
  ["workingCapital", /\bworking capital\b/],
];
function metricsIn(q: string) {
  // "Debt to equity" and "debt service coverage" name one ratio, not the debt balance as well.
  const text = q.replace(/\bdebt (?=to equity|service coverage|servicing)/g, "debt_");
  const spaced = text.replace(/_/g, " ");
  return metricWords.filter(([key, pattern]) => pattern.test(key === "totalDebt" ? text.replace(/debt_\w+/g, "") : spaced)).map(([key]) => key)
    .filter((key, _, all) => !(key === "netIncome" && all.includes("netMarginPct") && !/\b(?:net income|net profit)\b/.test(q)));
}

const numbers: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, nine: 9, twelve: 12, eighteen: 18, "twenty four": 24, "twenty-four": 24,
};
function readTerm(q: string) {
  const match = /\b(\d+|twenty four|twelve|eighteen|nine|six|five|four|three|two|one|an?)(?: (?:more|extra|additional|further))? (months?|years?)\b/.exec(q);
  if (!match) return 0;
  const count = numbers[match[1]!] ?? Number(match[1]);
  return match[2]!.startsWith("year") ? count * 12 : count;
}
function readCut(q: string) {
  if (!/\b(?:rate|interest|coupon)\b/.test(q) || !/\b(?:cut\w*|reduc\w*|lower\w*|drop\w*|trim\w*|renegotiat\w*)\b/.test(q)) return 0;
  const match = /(\d+(?:\.\d+)?) ?(bps|basis points?|%|percent(?:age points?)?)/.exec(q);
  return match ? Math.round(Number(match[1]) * (match[2]!.startsWith("b") ? 1 : 100)) : 0;
}

const lengthen = /\b(?:extend\w*|extension|lengthen\w*|prolong\w*|stretch\w*|push\w* (?:it |that |this |them )?out|spread\w*|longer (?:term|tenure|tenor)|refinanc\w*|restructur\w*|reschedul\w*|renegotiat\w*)\b/;
const dispose = /\b(?:sell\w*|sale of|exit\w*|divest\w*|dispos\w*|liquidat\w*|wind(?:ing)? down|shut\w* down|clos(?:e|ing) down)\b/;
const hypothetical = /\b(?:what if|what happens|what would|how about|what about|suppose|if we|can we|could we|should we|lets|try|model|simulate|test)\b/;
const comparing = /\b(?:compar\w*|versus|vs|instead|rather than|better than|alternatively)\b/;
const workingCapitalLever = /\b(?:payables?|receivables?|suppliers?|customers?|collections?|inventor(?:y|ies)|creditor days)\b/;
const loanReference = /\b(?:that|this|the|its|it|same) ?(?:loan|lender|facility|bank|debt|one|term|tenure|maturity|repayments?)?\b/;
const loanNoun = /\b(?:loans?|lenders?|facilit(?:y|ies)|banks?|debts?|borrowings?|creditors?|term|tenure|tenor|maturit(?:y|ies)|repayments?)\b/;

type Scenario = { loanId: string | null; months: number; bps: number };
export interface Focus { loanId: string | null; projectId: string | null; scenario: Scenario | null; request: Topic | null }

function route(question: string, subjects: Subjects, focus: Focus): Resolution {
  const none = { status: "none", question } as const;
  const answer = (request: Topic): Resolution => ({ status: "answer", request });
  const loans = find(question, subjects.loans);
  const projects = find(question, subjects.projects);
  // Match topics with record names removed, so a lender called "Risk Capital" is not a risk question.
  const both = find(find(question, [...subjects.loans, ...subjects.projects]).remaining, [{ id: "", name: subjects.company }]);
  const text = normalize(question);
  const q = both.remaining.replace(/§/g, " ").replace(/\s+/g, " ").trim();
  if (/\b(?:standalone|quarterly|next year|q[1-4]|forecast year)\b/.test(q)) return none;

  function classify(): Resolution {
    const months = readTerm(text);
    const bps = readCut(text);
    const selling = dispose.test(q) && (hypothetical.test(q) || comparing.test(q));
    const extending = (lengthen.test(q) || bps > 0) && !workingCapitalLever.test(q) && !selling
      && (hypothetical.test(q) || months > 0 || bps > 0) && (loanNoun.test(q) || loans.ids.length > 0 || loanReference.test(q));

    if (selling && !/\bwhich\b/.test(q)) {
      if (projects.ids.length > 1) return { status: "clarify", ask: "project" };
      // "Selling an underperforming project" and "selling it" both resolve to a verified project.
      const generic = /\b(?:projects?|it|one|that|this|business|unit|assets?)\b/.test(q);
      const projectId = projects.ids[0] ?? (/\b(?:that|this|it|same)\b/.test(q) && !comparing.test(q) ? focus.projectId : null)
        ?? (generic ? subjects.weakestProjectId : null);
      if (!projectId) return generic ? answer({ topic: "projects" }) : none;
      return comparing.test(q) ? answer({ topic: "compare", projectId, extend: focus.scenario }) : answer({ topic: "exit", projectId });
    }
    if (extending) {
      if (loans.ids.length > 1) return { status: "clarify", ask: "loan" };
      const everything = /\b(?:all|every|each|entire|whole)\b/.test(q) || /\b(?:our|the|my) (?:debts|loans|facilities|loan book|debt|borrowings?)\b/.test(q);
      const pronoun = /\b(?:that|this|it|its|same|the (?:loan|lender|facility|bank|one))\b/.test(q);
      const only = subjects.loans.length === 1 ? subjects.loans[0]!.id : null;
      const loanId = loans.ids[0] ?? (everything ? null : pronoun ? focus.loanId ?? only : focus.loanId ?? only);
      if (pronoun && !everything && !loanId) return { status: "clarify", ask: "loan" };
      if (!months && !bps) return { status: "clarify", ask: "terms" };
      return answer({ topic: "extend", loanId, months, bps });
    }

    const active = subjects.years.at(-1);
    const matched = [...q.matchAll(/\b(?:fy ?(?:20)?|20)(\d{2})\b/g)].map(match => match[1]!);
    const previous = /\b(?:last|previous|prior) (?:financial |fiscal )?year\b/.test(q);
    const metrics = metricsIn(q);
    const spanning = /\b(?:trends?|trending|histor(?:y|ical|ically)|yoy|year (?:over|on) year|over (?:the )?(?:last|past)|(?:last|past) (?:\w+ )?years|since (?:last|fy)|over time|multi year|evolv\w*|chang(?:e|ed|es|ing))\b/.test(q)
      || /\bhow (?:has|have|did|is|are) .*\b(?:perform\w*|develop\w*|progress\w*)\b/.test(q);
    const earlier = matched.map(year => subjects.years.find(label => label.slice(-2) === year));
    if (earlier.includes(undefined)) return none;
    const year = previous ? subjects.years.at(-2) ?? null : earlier.find(label => label !== active) ?? null;
    if (previous && !year) return none;
    // "How do we reduce debt?" states a goal, not a claim about the record.
    const seeking = /\b(?:how (?:do|can|could|should|would|might) (?:we|i|management)|what (?:can|could|should|must) (?:we|i|management) do|ways? to|help (?:us|me)|want to|need to)\b/.test(q);
    const premise = seeking ? null : directionOf(q);
    if (year && !loans.ids.length && !projects.ids.length) return answer({ topic: "trend", metrics, year, premise });

    if (/\b(?:which|what|whose) (?:\w+ ){0,3}(?:loan|lender|facility|bank|creditor|debt|borrowing)s?\b/.test(q) && !/\bmatur\w*|covenants?\b/.test(q)
      && /\b(?:pressure|squeez\w*|strain\w*|stress\w*|burden\w*|hurt\w*|worst|riski\w*|risk|expensive|costl\w*|heav\w*|hardest|dangerous|problem\w*|troubl\w*|default|priorit\w*|first|worr\w*|concern\w*)\b/.test(q)) {
      return answer({ topic: "loan_pressure" });
    }
    if (loans.ids.length || projects.ids.length) return none;
    if (/\b(?:projects?|investments?|ventures?|business units?|portfolio)\b/.test(q)
      && /\b(?:poor\w*|weak\w*|low|bad\w*|worst|losing|loss|underperform\w*|under perform\w*|unprofitable|destroy\w*|drag\w*|wast\w*|fail\w*|returns?|hurting|worth)\b/.test(q)
      && !/\b(?:best|highest|top|strongest|exit value|npv|irr)\b/.test(q)) return answer({ topic: "projects" });
    if (/\b(?:ratios?|metrics?|indicators?|pillars?|kpis?)\b/.test(q)
      && /\b(?:concern\w*|worr\w*|weak\w*|bad|poor\w*|problem\w*|distress\w*|alarm\w*|red|unhealthy|watch|fail\w*|troubl\w*|attention|risk\w*|below|off track|worst)\b/.test(q)) {
      return answer({ topic: "ratios" });
    }
    if (/\b(?:(?:making|make|made|running at|posting|reporting) (?:a |any )?(?:net )?loss(?:es)?|los(?:e|ing) money|loss making|in the red|net loss(?:es)?|unprofitable|not (?:making (?:a |any )?(?:profits?|money)|profitable)|why .*\bloss(?:es)?)\b/.test(q)) {
      return answer({ topic: "profitability", premise: "loss" });
    }
    if (spanning && !/\bwhy\b/.test(q)) return answer({ topic: "trend", metrics, year: null, premise });
    if (/\b(?:margins?|profit\w*|earnings|bottom line)\b/.test(q) && (premise || /\b(?:low|thin|weak\w*|poor|hurting|bad)\b/.test(q))) {
      return answer({ topic: "profitability", premise });
    }
    if (/\b(?:over ?leveraged|over ?indebted|too much (?:debt|leverage|borrowing))\b/.test(q)
      || /\b(?:debts?|borrowings?|leverage|indebted\w*|interest (?:cost|burden|expense|bill)s?)\b/.test(q)
      && (premise || /\bwhy\b.*\bhigh\b/.test(q) || seeking && directionOf(q))) return answer({ topic: "debt", premise });
    if (premise && metrics.length && /\b(?:why|is|are|has|have|did|what)\b/.test(q)) return answer({ topic: "trend", metrics, year: null, premise });
    if (!/\b(?:projects?|risk scores?)\b/.test(q)
      && /\b(?:risks?|risky|worr\w*|struggl\w*|vulnerab\w*|default\w*|insolven\w*|bankrupt\w*|troubl\w*|danger\w*|expos(?:ed|ures?)|threat\w*|fail\w*|collaps\w*|go(?:ing)? under|concern\w*|crisis|weak(?:ness\w*|est|)|(?:biggest|main|key|top|major|critical|urgent) (?:problem|issue|challenge|priorit|threat)\w*|(?:address|fix|tackle|do|solve|prioriti[sz]e) first|priorit\w*|focus on|most urgent|(?:going|go|gone|whats|is) wrong|red flags?|survive|losing cash|burning cash)\b/.test(q)) {
      return answer({ topic: "risk" });
    }
    // "What should we do about it?" returns to the subject of the previous answer.
    if (focus.request && /\b(?:do about|fix|solve|address|deal with|improve|resolve|why)\b.*\b(?:it|that|this|them|these|those)\b/.test(q) && q.split(" ").length <= 9) {
      return answer(focus.request);
    }
    return none;
  }

  const result = classify();
  if (result.status !== "none") return mentionsUnknownName(question, both.remaining, subjects) ? { status: "unknown" } : result;
  // Replace a pronoun with the record it refers to, then use the direct figure lookup.
  const name = (rows: Subject[], id: string | null) => rows.find(row => row.id === id)?.name;
  const loan = name(subjects.loans, focus.loanId);
  const project = name(subjects.projects, focus.projectId);
  return { status: "none", question: question
    .replace(/\b(?:that|this|the same) (?:loan|lender|facility|bank)(?:['’]s)?\b/i, match => loan ? loan + " loan" : match)
    .replace(/\b(?:that|this|the same) project(?:['’]s)?\b/i, match => project ? project + " project" : match) };
}

/** Replay recent questions to recover references. Earlier answers are never read. */
export function resolveQuestion(question: string, earlier: readonly string[], subjects: Subjects): Resolution {
  const focus: Focus = { loanId: null, projectId: null, scenario: null, request: null };
  for (const previous of earlier) {
    const loans = find(previous, subjects.loans).ids;
    const projects = find(previous, subjects.projects).ids;
    if (loans.length === 1) focus.loanId = loans[0]!;
    if (projects.length === 1) focus.projectId = projects[0]!;
    const result = route(previous, subjects, focus);
    if (result.status !== "answer") continue;
    const { request } = result;
    if (request.topic === "loan_pressure") focus.loanId = subjects.topLoanId;
    if (request.topic === "projects") focus.projectId = subjects.weakestProjectId;
    if (request.topic === "exit" || request.topic === "compare") focus.projectId = request.projectId;
    if (request.topic === "extend") {
      focus.scenario = { loanId: request.loanId, months: request.months, bps: request.bps };
      focus.loanId = request.loanId ?? focus.loanId;
    }
    focus.request = request;
  }
  return route(question, subjects, focus);
}
