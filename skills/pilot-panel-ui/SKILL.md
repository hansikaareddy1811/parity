---
name: pilot-panel-ui
description: Build or review Parity screens, financial ledgers, charts and simulation controls against the Kinetic Japanese Joinery design system. Use for layout, visual states, responsive behavior and keyboard accessibility.
---

# Build a Pilot Panel screen

Read the [design system](../../docs/design-system.md) for the exact palette, typography, route labels and screen responsibilities. Follow the [module build order](../module-builder/SKILL.md) before wiring live data.

1. Identify the decision, company, reporting period and baseline. Trace every value, delta, alert and chart point to verified data or an engine result. Send changed assumptions to the engine. Keep financial calculations, threshold checks and rounding out of components.
2. Use the F-structure with a pinned Flight Strip, numbered Switchboard and right Co-Pilot drawer. Mark the active route separately from alerts. Arrange the canvas as three or four hero KPIs → controls → ledger. Keep the source, unit and scenario visible.
3. Follow the Kinetic Japanese Joinery palette in `src/app/globals.css`. Use washi, hinoki and ceramic in light mode, urushi and smoked cedar in dark mode. Keep 1px bronze inlays, Instrument Serif headings and tabular JetBrains Mono figures. Pair cinnabar, jade and amber with readable status labels. Reserve the 14px frosted shoji effect for Co-Pilot.
4. Wire Radix controls with labels, keyboard steps and reset behavior. Keep editable assumptions distinct from verified facts. Show the same engine snapshot in the KPIs, Recharts plots, SVG faders and ledger.

## Kinetic Japanese Joinery instruments

- In Debt Lab, use the client entry in `src/components/three/Instrument.tsx`. Keep Three.js, React Three Fiber and Drei inside the dynamic import with SSR disabled. Reserve a 240px bronze frame and a hairline skeleton. Put each Canvas inside CanvasBoundary. Provide a CSS-only rendering for reduced motion, missing WebGL2, context loss and render errors.
- Use local procedural geometry and materials. Share the orthographic camera, warm key, cool fill, contact shadows and restrained pointer parallax. Avoid remote models and environment maps. Animate with time-based interpolation in `useFrame`, schedule frames only during motion and release shared GPU resources on unmount.
- In Radar, bind PrecisionDatumRail and the six cards to the same ordered engine readings. Keep the datum at 50%, clamp travel to 8–92% and preserve the engine status. Verify that either button opens inline telemetry, filters the ledger and supports Escape. Use HTML and SVG without WebGL.
- In Debt Lab, pass the engine's before and after debt, DSCR, loan allocations and covenant statuses to DebtEquilibriumSculpture. Use them only to position the beam, scale loan weights and tilt or level rings. Keep the figures and statuses readable independently of WebGL.

## Review before handoff

- [ ] Compare both themes on desktop and a narrow viewport. Long names, negative values and high zoom preserve labels, units and actions. Wide tables scroll locally.
- [ ] Check the Parity mark at tab size, the company selector on mobile and the PDF and Excel headings. Remove CSS gradients, drop shadows, detached cards and decorative signal colors.
- [ ] Exercise each instrument with normal motion, reduced motion and disabled WebGL. Verify the sliders, paydown, covenant cure and reset. Record actual WebGL draw cadence during drags against a 60 FPS target and inspect browser errors.
- [ ] Navigate using only the keyboard. Open the drawer from its toggle and shortcut, close with Escape and verify focus returns. Confirm status remains readable without color.
- [ ] Exercise a verified zero, a missing input, an unverified upload, a failed request and a changed scenario. Verify the UI preserves their different meanings.
- [ ] Change one assumption and reset it. Compare figures with engine output and check downstream modules for stale results. Confirm a red-flag action opens the intended module when present.
