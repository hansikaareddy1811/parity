import { describe, expect, it } from "vitest";
import { evaluatePortfolio } from "../capital";
import { evaluateProposal, ledgerPayback, type ProposalDTO } from "../investment";
import { dec } from "../utils";
import { demoProjects } from "./fixtures";

const plant: ProposalDTO = {
  id: "plant", name: "Bottling line", initialCapex: "100.00", riskScore: 4, strategicImportance: 7,
  cashFlows: ["40.00", "40.00", "40.00", "40.00", "40.00"],
};
// Independent year-by-year discounting in ordinary numbers.
const npvOf = (flows: number[], rate: number) => flows.reduce((sum, flow, year) => sum + flow / (1 + rate / 100) ** year, 0);
const net = (result: ReturnType<typeof evaluateProposal>) => result.schedule.map(row => Number(row.net));

describe("multi-year project valuation", () => {
  it("matches the five-year ledger model for equal cash flows", () => {
    for (const wacc of [0, 8.25, 12, 30]) {
      for (const project of demoProjects) {
        const annual = dec(project.annualRevenue).minus(project.operatingCosts).toString();
        const outlay = dec(project.initialInvestment).plus(project.additionalCapital).plus(project.remainingCapex).toString();
        const legacy = evaluatePortfolio([project], wacc).projects[0]!;
        expect(evaluateProposal({ ...plant, initialCapex: outlay, cashFlows: Array(5).fill(annual) }, wacc), project.name)
          .toMatchObject({ npv: legacy.npv, irrPct: legacy.irrPct, roiPct: legacy.roiPct });
      }
    }
  });

  it("values custom cash flows over the project's own life and discount rate", () => {
    const flows = [-100, 15, 35, 60, 45, 30, 12, 8];
    const result = evaluateProposal({ ...plant, cashFlows: flows.slice(1), discountRatePct: 14.5 }, 12);
    expect(net(result)).toEqual(flows);
    expect(result).toMatchObject({ lifeYears: 7, discountRatePct: 14.5, usesCompanyWacc: false });
    expect(result.npv).toBeCloseTo(npvOf(flows, 14.5), 2);
    expect(npvOf(flows, result.irrPct!)).toBeCloseTo(0, 3);
    expect(evaluateProposal({ ...plant, cashFlows: flows.slice(1), discountRatePct: null }, 12))
      .toMatchObject({ discountRatePct: 12, usesCompanyWacc: true });
    expect(evaluateProposal(plant)).toMatchObject({ discountRatePct: 12, usesCompanyWacc: true });
  });

  it("delays operations through construction and commits working capital when they start", () => {
    const result = evaluateProposal({ ...plant, rampUpYears: 2, workingCapital: "10.00", terminalValue: "20.00" }, 10);
    const flows = [-100, 0, -10, 40, 40, 40, 40, 70];
    expect(net(result)).toEqual(flows);
    expect(result).toMatchObject({ rampUpYears: 2, capex: 100, workingCapital: 10, capitalRequired: 110, lifeYears: 5 });
    expect(result.npv).toBeCloseTo(npvOf(flows, 10), 2);
    // 110 is recovered 70 / 40 of the way from the end of year 3.
    expect(result.paybackYears).toBe(4.75);
    expect(evaluateProposal({ ...plant, workingCapital: 10 }).schedule[0]!.net).toBe(-110);
  });

  it("taxes profit after depreciation, stops at full cost and adjusts for the sale value", () => {
    const result = evaluateProposal({ ...plant, taxRatePct: 25, depreciationRatePct: 40, terminalValue: 10 }, 10);
    expect(result.schedule.map(row => [row.depreciation, row.tax])).toEqual([[0, 0], [40, 0], [40, 0], [20, 5], [0, 10], [0, 12.5]]);
    expect(net(result)).toEqual([-100, 40, 40, 35, 30, 37.5]);
    // NOPAT leaves out the gain on sale: (200 - 100 - 25) / 5 on 100 invested.
    expect(result.roicPct).toBe(15);
    expect(result.roiPct).toBe(82.5);
    // The undepreciated balance shelters part of the final year.
    const partial = evaluateProposal({ ...plant, taxRatePct: 25, depreciationRatePct: 10 }, 10);
    expect(partial.schedule.at(-1)).toMatchObject({ operatingCash: 40, depreciation: 10, tax: 0, net: 40 });
  });

  it("carries losses forward inside the project without a refund", () => {
    const result = evaluateProposal({ ...plant, cashFlows: [-30, 10, 60], taxRatePct: 50 }, 10);
    expect(result.schedule.map(row => row.tax)).toEqual([0, 0, 0, 0]);
    const recovered = evaluateProposal({ ...plant, cashFlows: [-30, 10, 160], taxRatePct: 50 }, 10);
    expect(recovered.schedule.at(-1)!.tax).toBe(20);
  });

  it("separates simple from discounted payback and leaves an unrecovered outlay null", () => {
    const result = evaluateProposal(plant, 10);
    expect(result.paybackYears).toBe(2.5);
    // Discounted receipts are 36.36, 33.06 and 30.05, so 30.58 is still open after year 2.
    expect(result.discountedPaybackYears).toBe(3.02);
    const slow = evaluateProposal({ ...plant, cashFlows: Array(5).fill(22) }, 10);
    expect(slow).toMatchObject({ paybackYears: 4.55, discountedPaybackYears: null });
    expect(slow.npv).toBeLessThan(0);
    // A late closure cost pushes the balance below zero again, so the earlier crossing does not count.
    expect(evaluateProposal({ ...plant, cashFlows: [120, -60, 50] }, 0).paybackYears).toBe(2.8);
    expect(evaluateProposal({ ...plant, initialCapex: 0 }).paybackYears).toBe(0);
  });

  it("reports an IRR only when one valid rate exists", () => {
    expect(evaluateProposal({ ...plant, cashFlows: [110] }).irrPct).toBe(10);
    expect(evaluateProposal({ ...plant, cashFlows: [20, 20, 20, 20, 20] }).irrPct).toBe(0);
    expect(evaluateProposal({ ...plant, cashFlows: [50] }).irrPct).toBe(-50);
    expect(evaluateProposal({ ...plant, cashFlows: [400] }).irrPct).toBe(300);
    expect(evaluateProposal({ ...plant, cashFlows: [230, -132] }).irrPct).toBeNull();
    expect(evaluateProposal({ ...plant, cashFlows: [-5] }).irrPct).toBeNull();
    expect(evaluateProposal({ ...plant, initialCapex: 0 })).toMatchObject({ irrPct: null, roiPct: null, roicPct: null });
    // No outlay today, but working capital when operations start.
    expect(evaluateProposal({ ...plant, initialCapex: 0, workingCapital: 10, rampUpYears: 1, cashFlows: [1] }).irrPct).toBe(10);
  });

  it("rejects terms outside the model", () => {
    for (const change of [
      { cashFlows: [] }, { cashFlows: Array(31).fill(1) }, { rampUpYears: 1.5 }, { rampUpYears: -1 }, { rampUpYears: 11 },
      { initialCapex: -1 }, { workingCapital: -1 }, { terminalValue: -1 }, { taxRatePct: 101 }, { depreciationRatePct: -1 },
      { discountRatePct: -100 },
    ]) expect(() => evaluateProposal({ ...plant, ...change }), JSON.stringify(change)).toThrow(RangeError);
  });

  it("adds payback to a ledger project without changing its valuation", () => {
    const row = { initialInvestment: 60, additionalCapital: 20, remainingCapex: 20, annualRevenue: 90, operatingCosts: 50 };
    expect(ledgerPayback(row, 10)).toEqual({ paybackYears: 2.5, discountedPaybackYears: 3.02 });
    expect(ledgerPayback({ ...row, annualRevenue: 60 })).toEqual({ paybackYears: null, discountedPaybackYears: null });
  });
});
