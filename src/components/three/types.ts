import type { IndicatorStatus } from "@/engine/ratios";

export interface HealthInstrumentProps {
  level?: boolean;
  indicators: readonly { name: string; value: string; status: IndicatorStatus }[];
  hovered: number | null;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
}

export interface DebtInstrumentProps {
  level?: boolean;
  beforeTotalDebt: number | string;
  afterTotalDebt: number | string;
  beforeDscr: number | null;
  afterDscr: number | null;
  beforeLabel: string;
  afterLabel: string;
  covenants: readonly { beforeStatus: "pass" | "breach"; afterStatus: "pass" | "breach" }[];
  loans: readonly { loanId: string; beforePrincipal: number | string; afterPrincipal: number | string }[];
}

export type InstrumentProps =
  | { kind: "health"; data: HealthInstrumentProps }
  | { kind: "debt"; data: DebtInstrumentProps };
