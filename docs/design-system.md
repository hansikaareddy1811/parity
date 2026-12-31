# Parity · Kinetic Japanese Joinery

The first scan should tell a CFO which company is open, how long its cash lasts, and which decision needs attention. Keep operational values aligned across the screen so a change is easy to trace from assumption to outcome.

## Materials and typography

| Role | Washi & Hinoki · default | Urushi & Smoked Cedar |
| --- | --- | --- |
| Page · `--paper` | `#F4EFE6` | `#11100F` |
| Trays · `--ceramic` | `#FAF7F2` | `#1A1816` |
| Inset sections · `--wash` | `#EAE2D3` | `#221F1B` |
| Ink · `--ink` | `#161514` | `#F0EAE0` |
| Inlay · `--bronze` | `#A6895B` | `#B89B6A` |
| Shared 1px edge · `--line` | Bronze at 35% | Bronze at 35% |

The Flight Strip, Switchboard, KPI trays and ledgers meet along shared bronze hairlines. Keep corners square or within 2px. The paper grain is a local SVG noise tile in a fixed, pointer-transparent layer at 0.03 opacity. Avoid gradients, neon effects and CSS shadows. Only the Co-Pilot drawer uses frosted glass. Only the Debt Lab balance casts contact shadows.

Use the two-piece P in [icon.svg](../src/app/icon.svg) in the Flight Strip and browser tab. Keep its light stem, bronze crossbar and dark field legible at 16px. Repeat the mark in the PDF masthead. Keep the Parity name in page titles, workbook titles, sheet mastheads and print footers.

Use Instrument Serif for headings and JetBrains Mono for badges and figures. Load both with `next/font/google`. Set `font-variant-numeric: tabular-nums` on financial figures, including deltas, slider values, chart ticks and tooltips. Right-align amounts, keep precision consistent within a column and label currency, scale and period. Preserve the engine's sign and rounding.

## Operational signals

| Signal | Meaning | Paired text examples |
| --- | --- | --- |
| Cinnabar Vermilion `#C83E2B` | Distress, negative cash, covenant breach, exit | Distressed · Breach · Exit |
| Moss Jade `#2E6F56` | Healthy operation, cash unlocked, continuation | Healthy · Unlocked · Continue |
| Amber `#C27D2B` | Watch condition, pending review | Watch · Review |

Use these colors only for status. Match each mark with a readable ink label, icon or line pattern. Reserve hairlines for structural separation. Use ink for focus rings and essential control boundaries. Check text and controls against both surfaces, especially small amber labels.

## Shoji entrance

[IntroReveal](../src/components/pilot/IntroReveal.tsx) sits above the live layout on the first visit in a tab. Two paper panels share a 1px brushed bronze seam. Center the Instrument Serif wordmark over an 11px JetBrains Mono subtitle and a 160px bronze line. Draw the line over 750ms, fade the lockup at 800ms and open the panels from 900ms to 1450ms. Release pointer input as the fade begins.

The `parity:intro-seen` session flag prevents replay. Skip the entrance for reduced motion or unavailable session storage. A click or keypress dismisses it immediately. Preserve the dashboard's focus order.

## Welcome and help

After the first reveal, the root page offers a one-click preset launch and a separate private workspace. The preview faders illustrate a distressed company and a recovery above the Parity Datum. The question mark in the Flight Strip opens a keyboard-accessible guide with the module map and sandbox reset. Welcome, the guide, Data Hub and Co-Pilot share one AI key form. Jade indicates a saved browser configuration. The connection test uses the current draft and is cleared on any edit.

## Account access

The Switchboard footer uses a bronze hairline with a sign-in link or the signed-in email and a sign-out action. The same controls appear in mobile navigation. Keep the demo available without an account. Data Hub presents a bronze-bordered prompt before handling private files. Sign-in and signup pair a Hinoki introduction with a simple form, visible labels, inline errors and a link back to the sandbox. Stack the two surfaces on small screens.

## Financial year

The demo page header pairs a native financial year dropdown with a calendar icon and chevron, followed by Consolidated and INR in crores. Keep the control keyboard accessible and the year visible across all six modules. Use the verified period label in private workspaces with one matching schedule.

## F-structure

1. **Flight Strip.** Pin company name, distress grade, runway in weeks to Day Zero, total debt and verification status above the working area. Keep this context visible while scrolling. Distinguish verified baseline from scenario results and label demo data throughout.
2. **Switchboard.** Place a slim numbered rail down the left. Use a strong ink marker for the current route and a separate status dot with an accessible alert label. Align the rail to the canvas grid.
3. **Canvas.** Lead with three or four oversized KPIs and compact monospace deltas against a named baseline. Follow with horizontal sliders, segmented toggles and presets where applicable. Finish with a dense hairline ledger with semantic column headers. Give verification and export tasks their own controls in the same hierarchy.
4. **Co-Pilot.** Open the right drawer with the visible toggle or ⌘K / Ctrl+K. Give it a title and close control. Move focus inside on open, keep focus within a modal drawer, support Escape and restore focus on close. Preserve the active scenario and scroll position.

| Rail | Primary task | Detail to retain |
| --- | --- | --- |
| 00 DATA | Set up company, upload and verify | Distress checklist, template downloads, source locations, editable Review & Confirm table |
| 01 RADAR | Diagnose six health indicators | Problem → Financial Evidence → Business Impact → Recommended Action. Link each action to 02, 03 or 04 |
| 02 SURVIVAL | Locate Day Zero and test liquidity | Week 1–13 balances, stress assumptions, working capital unlocked |
| 03 CAPITAL | Plan new spending, compare projects and set decisions | Constraint bar, recommended allocation, invested capital, performance counts, separate verdict and selected decision |
| 04 DEBT LAB | Test repayment and covenants | Maturities, terms by lender, collateral, cash from 02 and 03, before/after monthly cash flow, DSCR and breaches, scenario comparison with lifetime cost |
| 05 DOSSIER | Export a consistent scenario | Company, period, scenario, PDF and multi-tab Excel actions |

On narrow screens, wrap the pinned strip into compact rows and collapse the rail into a numbered navigation menu. Stack KPIs and controls, allow horizontal scrolling inside wide ledgers and retain row identifiers. The drawer can take the full viewport. Keep actions reachable at keyboard focus and at high zoom.

The desktop strip is 60px tall and the rail is 200px wide. The 400px Co-Pilot drawer slides in from the right. Use 14px backdrop blur, a dark lattice frame and a translucent surface of `rgba(244, 239, 230, 0.84)` in light mode or `rgba(17, 16, 15, 0.86)` in dark mode. Respect reduced motion when opening, closing or scrolling.

## Browser-local rescue mission

The demo adds a 38px strip under the Flight Strip. Align its title with the 200px rail and move the rail and scroll targets down by the same amount. Each objective is a link with a square bronze outline, a jade check on completion and an accessible status. Show the board dossier link at three completed objectives. On narrow screens shorten the visible link labels and keep the full accessible names. The dismiss button hides the strip for that preset until reset.

Keep the active company above the live telemetry. The menu pairs each company with its current grade and separates the upload link with a bronze rule. The Switchboard holds Simulate Turnaround and Reset on both desktop and mobile. Keep the active state jade. In the demo drawer show the selected company, five quick prompts and readable sources. A storage or AI outage must leave the simulation usable.

A completed mission levels both models while the inlays, tile statuses, grade and red flags retain their engine values. A successful plan can still carry residual risk. The CSS-only alternatives and numeric ledgers retain the same data.

## Interactive instruments

[Precision Datum Rail](../src/components/radar/PrecisionDatumRail.tsx) renders six HTML buttons with inline SVG graduations and a common bronze datum at 50%. The active engine grade sets the band. Distance from the healthy threshold sets travel within it, bounded by 8% and 92%. Lower debt to equity is favorable. A solved rescue sweeps the faders upward before they settle at the measured values. Preserve grades throughout. Select a fader or its card to inspect inputs, thresholds and actions. Escape closes the inspector. Reduced motion skips the sweep.

A pillar without its verified records shows **Data required**. Rest a muted steel cap on the datum with no lens or signal color, print an em dash and keep the grade blank. The inspector lists the missing records and links to their section in 00 DATA. [DataRequired](../src/components/pilot/DataRequired.tsx) uses the same wording for a locked module. An outdated cash schedule reads **Needs Renewal**. With no covenant terms, show **Covenants not assessed** in neutral ink. Never show a green zero.

Only Debt Lab loads [the balance](../src/components/three). The ledger and controls remain usable while the viewport loads. `Instrument.tsx` reserves a 240px frame with a bronze edge, draws the HTML labels and loads `InstrumentCanvas.tsx` using `next/dynamic` with SSR disabled. Its server output is a hairline skeleton. `CanvasBoundary.tsx` checks reduced motion and WebGL2 support on the client. Render the CSS balance on reduced motion, unavailable WebGL, context loss or a render failure.

Use procedural geometry and standard materials for the balance. Urushi is `#181716`, ceramic is `#FAF7F2` and bronze is `#B89B6A` with metalness 0.85 and roughness 0.28. Avoid model files and remote lighting maps. The orthographic camera follows the pointer slightly. A warm key, cool fill and soft contact shadows show depth. Keep the camera still at rest. Use demand rendering, bounded pixel density and time-based interpolation in `useFrame`. Invalidate frames until motion settles.

- **04 Debt Lab** places `DebtEquilibriumSculpture` beside the controls. Each loan contributes a lacquer weight scaled to its outstanding principal. Paydown shortens the stack and levels the beam. The ceramic counterweight responds to the change in DSCR. Each covenant has one ring that tilts on breach and levels on cure. Drive travel and color directly from the same before and after engine outputs as the ledger. Preserve missing DSCR as unavailable.

## Planning tables

**Constraint bar.** Four limits sit in one hairline row at the top of 03 CAPITAL: investment budget and cash reserve as fields, then maximum risk and WACC as sliders. The row wraps to two columns on a tablet and one on a phone. Amounts apply on Enter or on leaving the field. Text that is not an amount returns to the last valid value.

**Allocation plan.** Four KPIs lead, then one row per proposal with approved proposals first. Every action has a word, a square status mark and a plain reason. **Approve** and **Continue** are jade, **Defer** is amber and **Exit** is cinnabar. Label the plan **Projection**. A proposal opens to its yearly cash schedule.

**Terms by lender.** One collapsed row per loan shows its balance, rate and terms in words. A loan follows the common terms until the user selects **Set its own terms**. Unused fields stay at zero.

**Scenario comparison.** Current baseline, Rate cut, Tenure extension and Combined plan are four right-aligned columns. A lever that is not in use reads **Not set**. Keep lifetime interest, fees and the change in lifetime cost below the monthly relief. Status color applies to the breach count only.

**Covenant editor.** Each loan has four optional fields with the unit × and the direction in the label. It starts open when no covenant exists and stays open after saving.

## Forecast and turnaround plan

**Source badges.** Contractual, Historical Avg and User Approved are text in a hairline border. They describe where a figure came from, so they never use status colors.

**Horizon and debt basis.** Both are segmented controls above the weekly ledger. **Restructured Debt Plan** stays disabled, with the reason beside it, until debt terms exist. Tables longer than 13 weeks scroll inside their own region.

**Actual vs. forecast.** Two fields sit beside the open week's forecast, and the signed variance updates as the user types. Closed weeks stay visible under the open one.

**Cash Allocation Conflict.** The banner sits above the KPIs in 01, 03 and 04. It is Cinnabar when the pool is overdrawn and Amber when it is below the reserve. It states both claims, the shortfall and links to the other module. Do not show it while the plan fits.

**Baseline and combined.** The Radar summary uses two right-aligned columns and names each change in words. In **Simulate Turnaround** the rail has a Baseline / Combined switch, and a thin tick marks the baseline position.

## Historical Trends

The section sits below the Red Flag Feed in 01 RADAR once two full years are verified. One year shows a single-line note. Emerging risks come first, then the comparison table, then four compact charts. The table uses tabular numerals and pairs each arrow with Better, Worse or Steady, so color is never the only signal. A rising cost is Cinnabar even though its arrow points up.

Charts are inline SVG with one axis each. The first series is solid ink and the second is dashed bronze. Both carry a direct label and value. Debt and revenue share an index with the first year at 100. A missing year breaks the line. Status colors stay reserved for the grade and pillar counts.

## Interaction and evidence

- Use Tailwind v4 tokens for surfaces, ink, lines and signals. Use Radix primitives for sliders, tabs and dialogs, including the drawer. Give each slider a label, unit, current value, keyboard operation and a precise input alternative. Provide a reset to the verified baseline.
- Render engine results in Recharts with sparse ticks and hairline grids. Use inline SVG faders for the scorecard. Pair charts with accessible text and ledger values. Mark Day Zero with a labelled point. If cash stays positive, state that no depletion occurs within 13 weeks.
- In 00, show parsing, mapping and Review & Confirm as separate steps. Identify whether mapping is local or uses the configured cloud provider before processing. If a page has no readable text, name the pages and offer Visual OCR, a switch to a vision model, manual entry or continuing without them. Send no image until the user chooses. If mapping fails, offer a retry without re-uploading the same file.
- Review a PDF side by side. The original page sits on a Hinoki tray at the left with a bronze edge, page controls and a badge for Digital Text, PDF.js Fallback or Visual OCR. Scope, reporting year and printed unit lead the right pane, followed by each value in ₹ Cr beside its printed text, confidence and a `p. X` pill that turns the document to that page. Stack the panes below 1180px. Leave prior-year and standalone records unticked with the reason beside the checkbox.
- Keep uploaded drafts in 00 until human confirmation. Distinguish a verified zero from unavailable data. Show an em dash with the reason and a route to review missing inputs. Distinguish loading, empty, failed and stale results. Never display an old scenario under new assumptions.
- A Co-Pilot brief opens with the conclusion, then short findings, one-click scenarios, suggested next steps and links to the source records. The complete source list stays in a disclosure. Keep a conversation when controls change and label the answers that came before the change.
- Keep citations beside Co-Pilot claims and let users inspect the cited statement, period and source location. Keep unavailable answers explicit. See the [grounding skill](../skills/ai-grounding/SKILL.md).

Use the [Pilot Panel implementation checklist](../skills/pilot-panel-ui/SKILL.md) when building or reviewing a screen.
