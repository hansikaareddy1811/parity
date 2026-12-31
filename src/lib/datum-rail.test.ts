import { expect, it } from "vitest";
import { calculateRatios } from "@/engine/ratios";
import { computeSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { presetIds } from "@/sandbox/types";
import { datumPosition, railReadings } from "./datum-rail";

it("uses the full travel with the midpoint exactly at parity", () => {
  expect(datumPosition("healthy", 0, 1)).toBe(50);
  expect(datumPosition("healthy", 0.5, 1)).toBe(71);
  expect(datumPosition("healthy", 100, 1)).toBe(92);
  expect(datumPosition("watch", 0, 1)).toBe(49);
  expect(datumPosition("watch", -1, 1)).toBeGreaterThan(datumPosition("distressed", -0.1, 1));
  expect(datumPosition("distressed", -100, 1)).toBe(8);
});

it.each(presetIds)("keeps every %s verdict on its own side of parity before and after rescue", id => {
  for (const plan of [undefined, SOLVED_OVERLAYS[id]]) {
    const state = computeSandbox(SANDBOX_PRESETS[id], plan);
    const rows = railReadings(state.scorecard, state.base.statement, state.debt, state.refinancedPrincipal);
    expect(rows.map(r => r.short)).toEqual(["LIQ", "SOL", "PROF", "EFF", "CF", "DEBT"]);
    for (const row of rows) {
      expect(row.status).toBe(state.scorecard.indicators[row.id]);
      expect(row.position).toBeGreaterThanOrEqual(8);
      expect(row.position).toBeLessThanOrEqual(92);
      expect(row.position >= 50).toBe(row.status === "healthy");
    }
  }
});

it("treats leverage as a ceiling and preserves missing cash flow and fallback DSCR basis", () => {
  const { base, debt } = computeSandbox(SANDBOX_PRESETS["sample-ev"]);
  const s = { ...base.statement, totalEquity: 1300, operatingCashFlow: null };
  const rows = railReadings(calculateRatios(s, base.loans), s, debt);
  expect(rows[1]).toMatchObject({ threshold: "≤ 1.50×", gap: "+0.50× above parity" });
  expect(rows[4]).toMatchObject({ live: "—", gap: "Distance unavailable", status: "watch" });
  expect(rows[5]!.inputs[0]![0]).toBe("EBITDA less capex");
});

it("retains a watch verdict even when a ratio rounds to its target", () => {
  const { base, debt } = computeSandbox(SANDBOX_PRESETS["sample-ev"]);
  const s = { ...base.statement, currentAssets: "149.9999", currentLiabilities: 100 };
  const [row] = railReadings(calculateRatios(s, base.loans), s, debt);
  expect(row!.position).toBeLessThan(50);
  expect(row!.gap).not.toBe("At parity");
});
