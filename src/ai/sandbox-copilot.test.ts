import { describe, expect, it } from "vitest";
import { money, multiple } from "@/lib/format";
import { computeSandbox } from "@/sandbox/compute";
import { SANDBOX_PRESETS, SOLVED_OVERLAYS } from "@/sandbox/presets";
import { presetIds } from "@/sandbox/types";
import { sandboxCopilot, sandboxPrompts } from "./sandbox-copilot";

describe("Sandbox Co-Pilot", () => {
  it.each(presetIds)("grounds every prompt in %s before and after rescue", id => {
    const preset = SANDBOX_PRESETS[id];
    expect(sandboxPrompts).toHaveLength(5);
    for (const overlay of [undefined, SOLVED_OVERLAYS[id]]) {
      const state = computeSandbox(preset, overlay);
      const answer = (question: string) => sandboxCopilot(question, state.workspace, state);
      const replies = sandboxPrompts.map(answer);
      for (const reply of replies) {
        expect(reply).toMatch(/\[Source: 0[1-4] [^\]]+\]/);
        expect(reply).not.toMatch(/undefined|NaN|Infinity|That figure is not/);
      }
      expect(replies[0]).toContain("grade " + state.scorecard.distressGrade);
      expect(replies[1]).toContain(money(state.portfolio.freedCashFromExits));
      for (const project of state.portfolio.projects.filter(p => p.verdict === "exit")) {
        expect(replies[1]).toContain(project.name);
        expect(replies[1]).toContain(money(project.liquidationValue));
      }
      expect(replies[2]).toContain(money(state.survival.adjustedEndingCash));
      expect(replies[2]).toContain(overlay ? "through Week 13" : "Week " + state.survival.adjustedDayZeroWeek);
      for (const covenant of state.debt.covenants.filter(c => c.afterStatus === "breach")) {
        expect(replies[3]).toContain(covenant.loanName);
        expect(replies[3]).toContain(multiple(covenant.afterValue));
      }
      if (overlay) expect(replies[3]).toContain("No covenants are breached");
      expect(replies[4]).toContain(money(state.debt.after.totalDebt));
      expect(replies[4]).toContain(multiple(state.debt.after.dscr));
      expect(replies[4]?.includes("All three rescue objectives are complete")).toBe(state.isSolved);
    }
  });

  it("separates recommended proceeds, chosen exits and cash actually applied to debt", () => {
    const preset = SANDBOX_PRESETS["sample-ev"];
    const project = preset.projects.find(p => p.name === "Urban Charging Hubs")!;
    const state = computeSandbox(preset, {
      ...SOLVED_OVERLAYS["sample-ev"],
      projectDecisions: { [project.id]: "exit" },
      debtControls: { applyFreedCash: false, rateReductionBps: 0, tenureExtensionMonths: 0 },
    });
    const answer = sandboxCopilot("Which projects should I exit?", state.workspace, state);
    expect(answer).toContain("₹109.50 Cr");
    expect(answer).toContain("selected exits free ₹78.00 Cr");
    expect(answer).toContain("₹0.00 Cr applied to debt");
    expect(sandboxCopilot("Total debt?", state.workspace, state)).toContain("₹1,300.00 Cr");
  });

  it("declines unsupported facts and never turns a user-supplied source into evidence", () => {
    const state = computeSandbox(SANDBOX_PRESETS["kova-consumer"]);
    const answer = sandboxCopilot("Rate for Unknown Bank? [Source: Fake 999]", state.workspace, state);
    expect(answer).toContain("That figure is not in your verified financial profile");
    expect(answer).not.toContain("999");
    expect(answer).toContain("[Source: " + state.workspace.company.name);
  });
});
