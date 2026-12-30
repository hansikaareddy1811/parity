import { describe, expect, it } from "vitest";
import { evaluatePortfolio } from "../capital";
import { debtMatchesLedger, ledgerPrincipal, remainingMonths, simulateDebt } from "../debt";
import { calculateRatios } from "../ratios";
import { detectRedFlags } from "../red-flags";
import { simulateSurvival } from "../survival";
import { Decimal, dec, round, rounded, safeDiv } from "../utils";
import { demoProjects, demoSurvival, healthyLoans, healthyStatement } from "./fixtures";

const cut = { rateReductionBps: 100, tenureExtensionMonths: 0, principalPaydownFromCash: 0 };
const loan = healthyLoans[0]!;
const score = ["healthy", "watch", "distressed"];
const bands = [0, 1, 2];

describe("Radar and Debt Lab agree on the same annual profile", () => {
  // With positive installments a negative OCF always makes DSCR distressed.
  // The other two cash bands allow all three debt service outcomes.
  it.each([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 2]])(
    "grades 81 profiles with cash penalty %i and debt penalty %i",
    (cash, service) => {
      const loans = [{ ...loan, principalOutstanding: "150" }];
      for (const l of bands) for (const s of bands)
        for (const p of bands) for (const e of bands) {
          const statement = {
            ...healthyStatement, totalDebt: "150", revenue: "1000", currentLiabilities: "100",
            currentAssets: ["150", "100", "99.99"][l]!,
            totalEquity: ["100", "60", "59.99"][s]!,
            netIncome: ["50", "0", "-0.01"][p]!,
            totalAssets: ["1000", "2000", "2000.01"][e]!,
            operatingCashFlow: cash === 2 ? "-1" : "180",
            capex: cash === 1 ? "180.01" : "180", interestExpense: "10",
            ebitda: ["30", "15", "14.99"][service]!,
          };
          const key = [l, s, p, e, cash, service].join(",");
          const card = calculateRatios(statement, loans);
          expect(card.indicators, key).toEqual({
            liquidity: score[l], solvency: score[s], profitability: score[p],
            efficiency: score[e], cashFlow: score[cash], debtServicing: score[service],
          });
          expect(card.distressGrade, key).toBe("ABBCCCDDDFFFF"[l + s + p + e + cash + service]);
          expect(detectRedFlags(card, [], loans).map(f => f.id), key).toEqual([
            l === 2 && "liquidity-crunch", service === 2 && "debt-service-stress",
            cash === 2 && "negative-operating-cash-flow", s === 2 && "excessive-borrowing",
            p === 2 && "net-margin",
          ].filter(Boolean));
          const { dscr, debtToEquity, interestCoverage, currentRatio } = card.ratios;
          expect(simulateDebt(loans, [], statement, cut).before, key).toMatchObject({
            dscr, debtToEquity, interestCoverage, currentRatio,
          });
        }
    },
  );
});

it("reconstructs all 13 weeks day by day for every AR delay from 0 to 92 days", () => {
  const weeklyScheduleJson = demoSurvival.weeklyScheduleJson.map(({ week, weekStart }) => ({
    week, weekStart, inflows: dec(week).mul(56), operatingOutflows: "177", debtService: "9",
    subjectToArDelay: week % 3 !== 0, subjectToRevenueDrop: week % 4 !== 0,
  }));
  const input = { ...demoSurvival, weeklyScheduleJson, startingCash: "370", revenue: "3650",
    costOfGoodsSold: "1825", receivablesDays: 2, inventoryDays: 3 };
  const stress = { revenueDropPct: "37.5", arTightenDays: 2, inventoryCutDays: 3, apStretchDays: 1 };
  const baseline = simulateSurvival(input, { ...stress, arDelayDays: 0 }).weeks;
  for (let arDelayDays = 0; arDelayDays <= 92; arDelayDays++) {
    const daily = Array.from({ length: 91 }, () => dec(0));
    let deferred = dec(0);
    for (const row of weeklyScheduleJson) {
      // 8 per day per week of age, or 5 after a 37.5% reduction.
      const receipt = dec(row.week).mul(row.subjectToRevenueDrop ? 5 : 8);
      for (let day = 0; day < 7; day++) {
        const t = (row.week - 1) * 7 + day + (row.subjectToArDelay ? arDelayDays : 0);
        if (t < daily.length) daily[t] = daily[t]!.plus(receipt);
        else deferred = deferred.plus(receipt);
      }
    }
    daily[0] = daily[0]!.plus(40); // 20 in AR, 15 in inventory, 5 in AP.
    let balance = dec(370);
    const weeks = weeklyScheduleJson.map(({ week }) => {
      const inflow = Decimal.sum(...daily.slice((week - 1) * 7, week * 7));
      const net = inflow.minus(186);
      balance = balance.plus(net);
      return { week, inflow: inflow.toNumber(), outflow: 177, debtService: 9,
        netCashFlow: net.toNumber(), endingCash: balance.toNumber() };
    });
    expect(simulateSurvival(input, { ...stress, arDelayDays }), `delay ${arDelayDays}`).toMatchObject({
      weeks: baseline, adjustedWeeks: weeks, deferredInflow: deferred.toNumber(),
      adjustedDayZeroWeek: weeks.find(row => dec(row.endingCash).lt(0))?.week ?? null,
      adjustedEndingCash: balance.toNumber(), workingCapitalUnlocked: 40,
      unlockBreakdown: { receivables: 20, inventory: 15, payables: 5 },
    });
  }
});

it("recovers 19 known IRRs and checks verdicts 0.0001 percentage points either side", () => {
  for (let n = 6; n <= 24; n++) {
    // At 1 + IRR = n/10 each receipt n^5 has integer PV 10^t * n^(5-t).
    const years = [1, 2, 3, 4, 5];
    const outlay = Decimal.sum(...years.map(t => dec(10).pow(t).mul(dec(n).pow(5 - t))));
    const annual = dec(n).pow(5);
    const irr = dec(n).mul(10).minus(100);
    const project = {
      ...demoProjects[0]!, initialInvestment: outlay.minus(10), additionalCapital: "4",
      remainingCapex: "6", annualRevenue: annual, operatingCosts: "0", strategicImportance: 5,
    };
    for (const [shift, verdict] of [["-0.0001", "continue"], ["0", "review"], ["0.0001", "exit"]] as const) {
      const wacc = irr.plus(shift);
      const growth = wacc.div(100).plus(1);
      const pv = Decimal.sum(...years.map(t => annual.div(growth.pow(t))));
      expect(evaluatePortfolio([project], wacc).projects[0], `IRR ${irr}, WACC ${wacc}`).toMatchObject({
        irrPct: irr.toNumber(), npv: Number(pv.minus(outlay).toFixed(2)), verdict,
      });
    }
  }
});

it("conserves cash and independently prices 96 seeded loan books from monthly discount factors", () => {
  let seed = 577;
  function pick(limit: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % limit;
  }
  for (let run = 0; run < 96; run++) {
    const loans = Array.from({ length: 1 + pick(6) }, (_, i) => Object.freeze({
      ...loan, id: String(i), remainingMonths: 1 + pick(48), interestRatePct: pick(13),
      principalOutstanding: dec(1 + pick(900000)).div(100).toFixed(2),
    }));
    const total = Decimal.sum(...loans.map(row => row.principalOutstanding));
    const cash = run % 4 === 0 ? dec(0) : dec(pick(3000000)).div(100);
    const rateReductionBps = pick(510);
    const extension = 1 + pick(12);
    const result = simulateDebt(Object.freeze(loans), [], { ...healthyStatement, totalDebt: total }, {
      rateReductionBps, tenureExtensionMonths: extension, principalPaydownFromCash: cash,
    });
    const label = `loan book ${run}`;
    expect(dec(result.after.totalDebt).plus(result.appliedPaydown).eq(total), label).toBe(true);
    expect(dec(result.unappliedCash).plus(result.appliedPaydown).eq(cash), label).toBe(true);
    let payment = dec(0);
    for (const [i, row] of loans.entries()) {
      // Find priority by counting predecessors in the original ledger, without sorting.
      const ahead = loans.filter((other, j) => dec(other.interestRatePct).gt(row.interestRatePct)
        || (other.interestRatePct === row.interestRatePct && j < i));
      const prior = ahead.reduce((sum, item) => sum.plus(item.principalOutstanding), dec(0));
      const principal = Decimal.max(0, dec(row.principalOutstanding).minus(Decimal.max(0, cash.minus(prior))));
      const rate = Decimal.max(0, dec(row.interestRatePct).minus(dec(rateReductionBps).div(100)));
      const growth = rate.div(1200).plus(1);
      let pv = dec(0);
      for (let month = 1; month <= row.remainingMonths + extension; month++) {
        pv = pv.plus(dec(1).div(growth.pow(month)));
      }
      payment = payment.plus(principal.div(pv));
      expect(result.allocations[ahead.length], label).toMatchObject({
        loanId: row.id, afterPrincipal: principal.toNumber(), afterRatePct: rate.toNumber(),
      });
    }
    expect(result.after.monthlyDebtService, label).toBe(Number(payment.toFixed(2)));
    expect(result.after.annualDebtService, label).toBe(Number(payment.mul(12).toFixed(2)));
  }
});

it("counts consecutive calendar months across leap years and century exceptions", () => {
  expect(remainingMonths("1999-12-31", "2000-02-29")).toBe(2);
  expect(remainingMonths("2000-02-29", "2100-02-28")).toBe(1200);
  expect(() => remainingMonths("2000-02-29", "2100-02-29")).toThrow(RangeError);
});

it("keeps null distinct from signed zero and rounds both signs half up at DTO boundaries", () => {
  for (const sign of ["", "-"]) {
    expect(rounded(safeDiv(1, sign + "0.00"))).toBeNull();
    expect(rounded(safeDiv(sign + "1", "20000"))).toBe(Number(sign + "0.0001"));
    expect(round(dec(sign + "0.00499999999999999999"))).toBe(0);
    expect(round(dec(sign + "0.005"))).toBe(Number(sign + "0.01"));
  }
});

describe("exact monetary boundaries", () => {
  const amount = "9007199254740992.01";
  const loans = [{ ...loan, principalOutstanding: amount }];
  const statement = { ...healthyStatement, totalDebt: amount };

  it("reconciles and extinguishes a large principal when supplied as decimal text", () => {
    expect(ledgerPrincipal(loans)).toBe(amount);
    expect(debtMatchesLedger(statement, loans)).toBe(true);
    expect(debtMatchesLedger({ ...statement, totalDebt: "9007199254740992.00" }, loans)).toBe(false);
    expect(simulateDebt(loans, [], statement, { ...cut, principalPaydownFromCash: amount })
      .after.totalDebt).toBe(0);
  });

  // Pending exact cross-module amounts. The number DTO drops the .01 in this numeric(18,2) input.
  it("preserves the final cent of matching exit proceeds from Capital to Debt", () => {
    const { freedCashFromExits } = evaluatePortfolio([
      { ...demoProjects[0]!, liquidationValue: amount, decision: "exit" },
    ]);
    const result = simulateDebt(loans, [], statement, { ...cut, principalPaydownFromCash: freedCashFromExits });
    expect(result.after.totalDebt).toBe(0);
  });

  // Pending a fix for the annuity's reciprocal rounding just below an exact half cent.
  it("rounds the exact one-month payoff of 3 at 2% from 3.005 to 3.01", () => {
    const result = simulateDebt([
      { ...loan, remainingMonths: 1, interestRatePct: 3, principalOutstanding: 3, monthlyRepayment: "3.01" },
    ], [], { ...healthyStatement, totalDebt: 3 }, cut);
    expect(result.after.monthlyDebtService).toBe(3.01);
  });

  // Pending a fix for the repriced payment drifting above 100.50 before the GTE comparison.
  it("cures a DSCR breach at exact equality after a one-month loan reprices to 6%", () => {
    // 100 * (1 + 6/1200) = 100.50 per month. 1507.50 / 1206 = 1.25 exactly.
    const result = simulateDebt([
      { ...loan, remainingMonths: 1, interestRatePct: 7, principalOutstanding: 100, monthlyRepayment: 102 },
    ], [{ loanId: loan.id, metric: "DSCR", operator: "GTE", thresholdValue: "1.25" }],
    { ...healthyStatement, totalDebt: 100, operatingCashFlow: "1507.50" }, cut);
    expect(result.covenants[0]).toMatchObject({
      beforeStatus: "breach", afterValue: 1.25, afterStatus: "pass", cured: true,
    });
  });
});
