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

export type InstrumentProps = { kind: "debt"; data: DebtInstrumentProps };
