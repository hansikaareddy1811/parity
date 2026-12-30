"use client";

import {
  CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { SurvivalResult } from "@/engine/survival";
import { money } from "@/lib/format";

const tick = { fill: "var(--muted)", fontSize: 11, fontFamily: "var(--font-figures)" };
const point = { r: 3, fill: "var(--paper)", strokeWidth: 1.5 };

export default function CashCurve({ result, changed }: { result: SurvivalResult; changed: boolean }) {
  const points = result.adjustedWeeks.map((row, index) => ({
    week: row.week, projected: row.endingCash, baseline: result.weeks[index]!.endingCash,
  }));
  const shortfall = points.find((row) => row.week === result.adjustedDayZeroWeek);
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
      <LineChart data={points} margin={{ top: 26, bottom: 6, left: 0, right: 32 }}
        title="Weekly closing cash balances in INR crores" accessibilityLayer>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="week" axisLine={false} tickLine={false} tickMargin={10}
          minTickGap={6} tick={tick} tickFormatter={(week) => "W" + String(week).padStart(2, "0")} />
        <YAxis tick={tick} axisLine={false} tickLine={false} width={48} tickMargin={10}
          domain={["auto", "auto"]} tickFormatter={(amount) => amount === 0 ? "" : String(amount)} />
        <Tooltip
          isAnimationActive={false}
          cursor={{ stroke: "var(--muted)", strokeDasharray: "3 4" }}
          contentStyle={{
            backgroundColor: "var(--paper)", border: "1px solid var(--line)",
            font: "11px var(--font-figures)", color: "var(--ink)",
          }}
          labelFormatter={(week) => "Week " + week}
          formatter={(value) => money(String(value)) + " Cr"}
        />
        <ReferenceLine y={0} ifOverflow="extendDomain" stroke="var(--bad)" strokeWidth={1.3}
          label={{ ...tick, fill: "var(--bad)", value: "₹0", position: "right", offset: 6 }} />
        {changed && (
          <Line dataKey="baseline" name="Baseline" stroke="var(--muted)" strokeWidth={1.5}
            strokeDasharray="5 4" isAnimationActive={false} dot={false} />
        )}
        <Line dataKey="projected" name={changed ? "Adjusted" : "Baseline"} stroke="var(--ink)"
          strokeWidth={2} isAnimationActive={false} dot={point} activeDot={{ ...point, r: 4, stroke: "var(--ink)" }} />
        {shortfall && (
          <ReferenceLine x={shortfall.week} stroke="var(--bad)" strokeDasharray="3 4"
            label={{ ...tick, value: "DAY ZERO", fill: "var(--bad)", position: "top", offset: 8 }} />
        )}
        {shortfall && (
          <ReferenceDot x={shortfall.week} y={shortfall.projected}
            stroke="var(--paper)" strokeWidth={2} fill="var(--bad)" r={5} />
        )}
      </LineChart>
    </ResponsiveContainer>
  );
}
