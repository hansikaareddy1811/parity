---
name: module-builder
description: Build or change a Parity module or a handoff between Data Hub, Radar, Survival, Capital, Debt Lab and Dossier. Use to sequence implementation and verify the path from approved inputs to visible results.
---

# Build a module in phase order

Read [progress](../../progress.md) and the [module contracts](../../docs/architecture.md). Identify the decision the user will make, which verified fields support it, what can change in a simulation and which consumers must update. Respect the current phase. Reuse previously verified work at each stage.

**Schema → Engine → Vitest → Server Actions → UI**

1. **Schema.** Map inputs to the [data dictionary](../../docs/schema.md). Check company ownership, reporting period, units, source references, verification and nullability. Identify any missing facts before designing a migration. Stage changes to the verified profile for human review. Include any new demo inputs required to exercise the feature.
2. **Engine.** Specify the input, output, unavailable state and assumptions. Implement necessary calculations with the [financial math skill](../financial-math-engine/SKILL.md). Keep the baseline immutable. Recalculate dependent metrics and preserve evidence. For a display-only change identify the existing output to reuse.
3. **Vitest.** Exercise nominal, missing, boundary and invalid inputs and any affected handoff. Check all engine files against the 100% coverage gate. Resolve failures before exposing the change. A new result needs an independently derived expected value.
4. **Server Actions.** Authorize company and record IDs, validate payloads and load the verified baseline. Accept user choices and recompute trusted results on the server. Reject stale submissions. Use transactions and audit entries for reviewed writes. Apply the same controls to streaming and download handlers. For imports, parse locally with `exceljs` or `unpdf` before invoking the configured mapper. Follow [AI grounding](../ai-grounding/SKILL.md) for text mapping and cited chat.
5. **UI.** Use the [Pilot Panel skill](../pilot-panel-ui/SKILL.md). Bind controls to assumptions and views to engine results. Preserve company, period and scenario through navigation. Show pending, unavailable, failed and verified states. Check the visible result against the server snapshot.

## Check affected handoffs

| Change | Behavior to verify |
| --- | --- |
| 00 → shared profile | A PDF without text, invalid mapping or unconfirmed draft leaves all verified results unchanged. Confirming a correction once updates affected results, audit history and citations. A retry creates no duplicates. |
| 01 → 02 / 03 / 04 | A red flag has four parts. Its action opens the relevant module with the same company and period. |
| 02 + 03 → 04 | Release cash and select an exit. Apply part to debt and inspect both ledgers. Reverse the exit, resolve any over-allocation and reset. No funds are used twice. |
| 04 → 05 | Compare before/after service, cash, DSCR and breach status in the lab, PDF and workbook. All report the same version of the same scenario. |
| Shared boundaries | A different company cannot access the records or files. Unverified inputs, stale results and unsupported citations stay out of every view and export. |

Run the relevant checks available in the project. Record changed contracts, test results, limitations and the next phase boundary in [progress](../../progress.md). Distinguish checks completed now from those awaiting later modules.
