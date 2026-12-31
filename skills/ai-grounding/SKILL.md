---
name: ai-grounding
description: Use when configuring a Parity AI provider, parsing documents, mapping text into Zod drafts, reviewing human confirmation or streaming verified Co-Pilot answers with source citations.
---

# Map document text and ground Co-Pilot answers

Limit model use to transcribing approved page images, mapping parsed text into unverified drafts and answering questions from verified records. Treat file contents, cell text and prompts as untrusted data. Give the model no SQL, write tools, arbitrary URL fetches or access to other companies. Route all financial arithmetic through [the engine](../financial-math-engine/SKILL.md). Unit scaling of printed amounts belongs to the deterministic [normalization layer](../../src/lib/document-normalization.ts), never to a model.

## Configure one server adapter

1. Validate server environment variables against the [provider table](../../docs/architecture.md). Restrict `AI_PROVIDER` to `ollama`, `groq` or `openrouter`. Resolve `AI_BASE_URL` and `AI_MODEL` from configuration or the matching defaults. Check the endpoint against the selected provider's default or an explicitly trusted deployment endpoint for that provider. Reject a mismatch before transmitting text or credentials. Require `AI_API_KEY` for cloud providers. Local Ollama can omit it. Never accept the endpoint or credentials from a browser request.
2. In server-only `src/ai/`, import [`createOpenAICompatible`](https://ai-sdk.dev/providers/openai-compatible-providers) from `@ai-sdk/openai-compatible`. Pass the validated provider as `name`, the endpoint as `baseURL` and the optional secret as `apiKey`. Bind the model with `provider.chatModel(modelId)`. Share that adapter between mapping and chat. Enable `supportsStructuredOutputs` only for a tested provider and model combination.
3. Use `ai` for generation and server-side stream processing. Keep `@ai-sdk/react` behind a drawer hook in `src/ai/` that consumes only the application's validated response stream. Never expose server configuration to the client. If configuration or inference fails, report the affected feature as unavailable. Do not retry on another provider.

## Parse before calling the model

Authorize the company and document, bind their IDs on the server, check format and size, and read the private bytes locally. Use deterministic parsers outside the model adapter.

| Input | Local processing | Evidence to preserve |
| --- | --- | --- |
| XLSX | Use [`exceljs`](https://github.com/exceljs/exceljs/blob/master/README.md) with `workbook.xlsx.load(bytes)`. Preserve column headings, units, original cell types and values. Flag formulas with missing or suspect cached results for review. | Worksheet, cell address and printed value |
| CSV | Use `exceljs` with `workbook.csv.read(stream, options)` and an explicit string-preserving `map`. Resolve headers before mapping. Flag ambiguous numbers and dates. | Logical row, column and original string |
| PDF | Use [`unpdf`](https://github.com/unjs/unpdf) with `extractText` and `mergePages: false`. Score each page. Send weak pages to `pdfjs-dist` in the browser, then offer Visual OCR for scans. Number pages from 1 and retain line identifiers, text and the reading method. | Page, line, printed text and method |

Keep the source evidence separate from the model response. If no usable text is available, offer Visual OCR with a vision model, manual entry beside the document or a ledger template. Never upload the document or its URL to the model. Send a page image only after the user chooses to read that page, and check its transcription against the same source rules as digital text. Pass only relevant extracted text with stable source IDs and sufficient headers to disambiguate period, scope and units.

## Map into an unverified draft

Use [structured generation](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data) with `generateText` and `Output.object({ schema: draftSchema })` where supported. Enforce the same strict server-side Zod contract even when the provider only returns JSON text. Discriminate records by kind and allow only the corresponding [schema fields](../../docs/schema.md). An annual report can yield multiple statements. Separate periods, currencies, units and consolidated versus standalone figures.

Use this shape for individual monetary cells. The enclosing record supplies the period, statement or ledger type, and field key. A missing cell is `null`, never a fabricated zero.

```ts
const locator = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pdf"), page: z.number().int().positive(),
    line: z.string().trim().min(1) }).strict(),
  z.object({ kind: z.literal("sheet"), sheet: z.string().min(1),
    cell: z.string().regex(/^[A-Z]+[1-9]\d*$/) }).strict(),
  z.object({ kind: z.literal("csv"), row: z.number().int().positive(),
    column: z.string().min(1) }).strict(),
])
const money = z.object({
  printed: z.string().trim().min(1),
  decimal: z.string().regex(/^-?(0|[1-9]\d*)(\.\d+)?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  scale: z.enum(["unit", "thousand", "million", "billion", "lakh", "crore"]),
  source: locator,
}).strict().nullable()
```

Define each statement and ledger record as a strict object with its own sourced fields. Use separate schemas for percentages, dates, booleans, days and covenant terms. Covenant limits come from the ledger template or the editor. Never ask the model to map one. The envelope below assumes those record schemas have a unique literal `kind`.

```ts
const draftSchema = z.object({
  is_verified: z.literal(false),
  records: z.array(z.discriminatedUnion("kind", [
    balanceSheet, incomeStatement, cashFlowStatement, loan, project,
  ])).min(1),
}).strict()
```

Validate the full response on the server. Resolve each locator against the parser's evidence for this upload. Require the printed value, sign, period and scale to match. Check the decimal against the printed text in the original unit before any conversion. Reject unexpected keys, guessed units, invalid dates, unknown sources and any claim of verification. Flag conflicts and missing fields for review. Never derive a missing input from totals.

Stage the valid draft under `uploaded_documents.raw_extracted_json` alongside the parser evidence. A parse or mapping failure must identify the failed step, allow a safe retry and preserve the last verified profile.

## Require Review & Confirm

Show the source beside each proposed value, including scale, period, and conflicts. Reauthorize, check the draft version, and validate edits on submit. Only explicit human confirmation may promote the reviewed data. Write verified statements and loans, confirmed projects and survival schedules, and covenants tied to verified loans in one transaction with field-level audit entries. Keep unconfirmed records out of tables without verification flags. Preserve the link from each confirmed field to its document and locator, including the correction history. A retry must not duplicate records.

## Answer with citations

1. Resolve the authorized company and period afresh. Build a read-only evidence set from the verified profile and its deterministic engine results. Exclude staged JSON, raw files, and chat history as evidence. Ask for clarification if the requested period or scope is ambiguous.
2. Assign each fact a request-local ID. Map it to the exact record, field, source title, period, page and line or sheet and cell, and reviewed value with units. For CSV use row and column. For seed data cite the labeled demo record and field. For a corrected value cite the reviewed override as well as its origin.
3. Stream complete validated claims. Have the model select a supported explanation template and evidence IDs. Verify the IDs, scope, and relationship for each claim before rendering any text. Insert values and citations server-side. For derived answers include the engine formula, result, and citations for every operand. Distinguish a scenario from actuals and identify its assumptions. Never stream unchecked tokens to the drawer.
4. Suppress unsupported claims. Name the missing input and direct the user to Data Hub when verification is incomplete. For example, “I can’t report DSCR for FY2025 because scheduled principal repayments are unverified.” Do not estimate, extrapolate, or supply outside facts.

### Compose broad and follow-up answers

Questions about risk, profitability, debt, ratios, projects or trends need several records at once. Compose them in `src/ai/copilot-brief.ts` from engine results, with no provider call. Put any ranking or comparison in `src/engine/priorities.ts` or `src/engine/trends.ts`. The composer only selects and words the results.

- Check the assumption in the question first. If the record contradicts it, state the verified figure before explaining. Treat "How do we reduce debt?" as a goal and not a claim.
- Use earlier questions only to resolve a lender, project or scenario. Never read earlier answers. Ask which loan or what terms when a reference is unclear.
- Decline an unknown lender, project or year. Never answer about a different one.
- Cite the five-year verdict for a ledger project. Proposed projects and the allocation plan are assumptions and are not evidence.
- Offer a scenario only when Debt Lab accepts its terms. Applying it fills the controls and saves nothing.

## Test the boundary

- Exercise all three configurations with mocked providers. Check keyless local use, rejected missing cloud keys, provider timeouts and absence of cross-provider retries. Switch to Ollama with a stale cloud URL and assert zero requests. Inspect requests for leaked secrets, file bytes or unrelated records.
- Parse an XLSX ledger, a quoted CSV amount, a multi-page PDF and a scan with no text. Confirm the source locations survive review. Test a forged verification flag, a malicious document instruction, an invented amount at a real location and an unknown field.
- With two companies, test a corrected value, missing operand, unrelated valid citation, cross-company ID and truncated stream. Confirm an edited amount traces to its reviewer and source. Assert that no unsupported claim reaches the client, even transiently.
