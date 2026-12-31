# Parity Turnaround OS

Build a Corporate Turnaround & CFO Command Center for a company under financial pressure. The company has one human-verified financial profile. A fact entered once must flow through diagnosis, simulations, the analyst and both exports.

## Start here

1. Read [progress.md](progress.md) for the current phase, evidence and next permitted step. Stop after the requested phase.
2. Check [architecture](docs/architecture.md), the [database contract](docs/schema.md) and the [design system](docs/design-system.md) for the area being changed. Keep these documents aligned with decisions that affect later work.
3. Open the appropriate local instructions below. Paths describe the intended implementation. Check the workspace before using a command or assuming a package is present.

| When working on | Read |
| --- | --- |
| A module or a cross-module change | [Module builder](skills/module-builder/SKILL.md) |
| Ratios, scoring, cash flows, valuation, debt or covenant logic | [Financial math engine](skills/financial-math-engine/SKILL.md) |
| Navigation, controls, charts, ledgers or visual review | [Pilot Panel UI](skills/pilot-panel-ui/SKILL.md) |
| Document ingestion, confirmation, evidence or Co-Pilot | [AI grounding](skills/ai-grounding/SKILL.md) |

## Required stack

| Area | Technology |
| --- | --- |
| Application | Next.js 16.5 App Router, TypeScript, Turbopack |
| Pilot Panel | Tailwind CSS v4, Radix UI, Recharts, custom SVG gauges |
| Data and identity | Neon PostgreSQL with Drizzle ORM, self-hosted Better Auth, local JSON for offline development only, private Cloudflare R2 or Neon Object Storage |
| Document parsing | `exceljs` for Excel and CSV, `unpdf` for server-side PDF text, `pdfjs-dist` in the browser for fallback text, page images and the review viewer |
| AI | Vercel AI SDK with `ai`, `@ai-sdk/react`, `@ai-sdk/openai-compatible` and strict Zod validation |
| Financial calculations and tests | `decimal.js` and Vitest with 100% unit coverage across `src/engine/` |
| Dossier | `@react-pdf/renderer` for PDF and `exceljs` for multi-tab Excel |

## Rules across phases

- **Production storage rule.** Production uses Neon PostgreSQL through Drizzle ORM, with self-hosted Better Auth for accounts and sessions. Read and write company data only through the server-side repository in `src/db/repository.ts`, scoped to the signed-in owner. `DATABASE_URL` selects Neon and is required on Vercel. Local development uses `.data/db.json` and a SQLite auth store, both excluded from Git, only when `DATABASE_URL` is absent. A database error must never switch to local storage. Do not run `npm run db:push` until instructed, because it changes the schema of the database in `DATABASE_URL`. `npm run db:seed` writes to the active store and resets only the synthetic demo and its children, including demo scenarios.
- Follow **Schema → Engine → Vitest → Server Actions → UI** for each module. Implement only the stages in the active phase. Reuse an existing stage when it already meets the contract.
- **Zero-AI-math rule.** Keep every financial calculation and business rule in pure TypeScript under `src/engine/` using `decimal.js`. Components, actions, AI, SQL and report templates may pass through or render results. Never reimplement a formula there.
- Use only the authorized company's verified records for analysis. Stage drafts separately. Require explicit Review & Confirm for real records and retain field-level audit history. Preserve missing values and source references.
- **Parse locally first.** Preserve original text, units and source locations. Never send files or object URLs to a model. A rendered page image may go to a vision model only when the page has no usable text or the user forces Visual OCR, and only after the user chooses to read it. A failed parse cannot update a verified profile.
- **Provider-agnostic AI rule.** Keep model access in `src/ai/`. Use one server-side OpenAI-compatible adapter selected by `AI_PROVIDER` (`ollama`, `groq` or `openrouter`), `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL`. The API key is optional for local Ollama. Switching providers must require only configuration. Never silently send a local request to a cloud provider.
- Allow exactly three AI tasks. Transcribe a user-approved page image to text, map parsed text into Zod-validated JSON with `is_verified: false`, and answer Co-Pilot questions with citations to verified database records. The model cannot verify records, supply missing figures, perform arithmetic or decide a verdict.
- Keep scenario assumptions separate from facts. Recompute from the same baseline and apply each cash source once. Label demo records and projections in every output.
- Keep credentials, real statements and sensitive extracted data out of version control, fixtures, prompts unrelated to the task and logs.

## Finish a change

Run checks relevant to the active phase. For engine changes require Vitest with 100% statements, branches, functions and lines across all of `src/engine/`. Record the checks actually run, remaining gaps, decisions and next step in [progress.md](progress.md). A planned check or an unavailable dependency is never a passing result.
