import { describe, expect, it } from "vitest";
import { simulateSurvival, type SurvivalProfileDTO, type SurvivalStressInput } from "../survival";
import { demoSurvival } from "./fixtures";

const base: SurvivalStressInput = {
  revenueDropPct: 0, arDelayDays: 0, arTightenDays: 0, inventoryCutDays: 0, apStretchDays: 0,
};
const healthy: SurvivalProfileDTO = {
  ...demoSurvival,
  startingCash: "5",
  revenue: "3650",
  costOfGoodsSold: "1825",
  weeklyScheduleJson: demoSurvival.weeklyScheduleJson.map(({ week, weekStart }) => ({
    week, weekStart, inflows: "70", operatingOutflows: "50", debtService: "10",
  })),
};

describe("13-week survival", () => {
  it("reproduces the verified demo baseline and first shortfall", () => {
    const result = simulateSurvival(demoSurvival, base);
    expect(result.weeks).toHaveLength(13);
    expect(result.weeks[0]).toEqual({
      week: 1, inflow: 27.4, outflow: 23.1, debtService: 10.43, netCashFlow: -6.13, endingCash: 12.37,
    });
    expect(result.weeks[7]?.endingCash).toBe(1.59);
    expect(result.weeks[8]?.endingCash).toBe(-1.2);
    expect(result.dayZeroWeek).toBe(9);
    expect(result.endingCash).toBe(-13.8);
    expect(result.adjustedWeeks).toEqual(result.weeks);
    expect(result.adjustedDayZeroWeek).toBe(9);
    expect(result.adjustedEndingCash).toBe(-13.8);
    expect(result.workingCapitalUnlocked).toBe(0);
  });

  it("applies one release, prorates delayed receipts and preserves the healthy baseline", () => {
    const original = structuredClone(healthy);
    const stress = { ...base, revenueDropPct: 10, arDelayDays: 3 };
    const stressed = simulateSurvival(healthy, stress);
    expect(stressed.dayZeroWeek).toBeNull();
    expect(stressed.endingCash).toBe(135);
    expect(stressed.adjustedDayZeroWeek).toBe(1);
    expect(stressed.adjustedEndingCash).toBe(17);
    expect(stressed.deferredInflow).toBe(27);
    const result = simulateSurvival(healthy, {
      ...stress, arTightenDays: 1, inventoryCutDays: 2, apStretchDays: 3,
    });
    expect(result.weeks).toEqual(stressed.weeks);
    expect(result.unlockBreakdown).toEqual({ receivables: 10, inventory: 10, payables: 15 });
    expect(result.workingCapitalUnlocked).toBe(35);
    expect(result.adjustedWeeks[0]).toMatchObject({ inflow: 71, endingCash: 16 });
    expect(result.adjustedWeeks[1]).toMatchObject({ inflow: 63, endingCash: 19 });
    expect(result.adjustedEndingCash).toBe(52);
    expect(result.adjustedDayZeroWeek).toBeNull();
    expect(healthy).toEqual(original);
  });

  it("uses annual verified flows for the demo release and can move Day Zero beyond week 13", () => {
    const result = simulateSurvival(demoSurvival, {
      ...base, arTightenDays: 2, inventoryCutDays: 2, apStretchDays: 1,
    });
    expect(result.unlockBreakdown).toEqual({ receivables: 8, inventory: 5, payables: 2.5 });
    expect(result.adjustedEndingCash).toBe(1.7);
    expect(result.adjustedDayZeroWeek).toBeNull();
  });

  it("keeps zero solvent and counts a negative result even if it rounds to zero", () => {
    const exact = { ...healthy, startingCash: 780 };
    const shock = { ...base, revenueDropPct: 100 };
    const result = simulateSurvival(exact, shock);
    expect(result.adjustedEndingCash).toBe(0);
    expect(result.adjustedDayZeroWeek).toBeNull();
    const tinyDeficit = simulateSurvival({ ...exact, startingCash: "779.999" }, shock);
    expect(tinyDeficit.adjustedEndingCash).toBe(0);
    expect(tinyDeficit.adjustedDayZeroWeek).toBe(13);
  });

  it("preserves individual stress exemptions and delays an eligible receipt by a full week", () => {
    const profile = {
      ...healthy,
      weeklyScheduleJson: healthy.weeklyScheduleJson.map((row) => ({
        ...row, subjectToRevenueDrop: row.week !== 1, subjectToArDelay: row.week !== 2,
      })),
    };
    const result = simulateSurvival(profile, { ...base, arDelayDays: 7, revenueDropPct: 50 });
    expect(result.adjustedWeeks.slice(0, 4).map((row) => row.inflow)).toEqual([0, 105, 0, 35]);
    expect(result.deferredInflow).toBe(35);
  });

  it("carries late inflows beyond week 13 without erasing debt service", () => {
    const result = simulateSurvival(healthy, { ...base, arDelayDays: 91 });
    expect(result.deferredInflow).toBe(910);
    expect(result.adjustedEndingCash).toBe(-775);
    expect(result.adjustedWeeks[12]?.debtService).toBe(10);
  });

  it("does not invent a release when revenue and cost of goods sold are zero", () => {
    const result = simulateSurvival({ ...healthy, revenue: 0, costOfGoodsSold: 0 }, {
      ...base, arTightenDays: 5, inventoryCutDays: 5, apStretchDays: 5,
    });
    expect(result.workingCapitalUnlocked).toBe(0);
    expect(result.adjustedEndingCash).toBe(135);
  });

  it.each([
    { revenueDropPct: 101 }, { revenueDropPct: -1 }, { arDelayDays: 1.5 },
    { arTightenDays: 93 }, { inventoryCutDays: 66 }, { apStretchDays: -2 },
  ])("rejects out-of-domain assumptions %o", (stress) => {
    expect(() => simulateSurvival(healthy, { ...base, ...stress })).toThrow(RangeError);
  });

  it("rejects missing, out-of-order or invalid calendar weeks", () => {
    const rows = healthy.weeklyScheduleJson;
    for (const weeklyScheduleJson of [
      rows.slice(1),
      rows.map((row) => ({ ...row, week: 1 })),
      rows.map((row) => ({ ...row, weekStart: "2025-02-30" })),
      rows.map((row) => ({ ...row, weekStart: "2025-02-01" })),
    ]) {
      expect(() => simulateSurvival({ ...healthy, weeklyScheduleJson }, base)).toThrow(RangeError);
    }
  });
});
