"use client";

import { GuideDrawer } from "./GuideDrawer";
import { useState, useTransition } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, Menu, Moon, Sparkles, Sun, X } from "lucide-react";
import { switchCompany } from "@/app/actions/company";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { gradeTone, PresetSelector } from "./PresetSelector";
import { num } from "@/lib/format";
import type { DistressGrade } from "@/engine/ratios";
import { Switchboard, type NavigationProps } from "./Switchboard";

type Props = {
  companyId?: string;
  companies: { id: string; name: string; isDemo: boolean }[];
  grade?: DistressGrade;
  // At least one record is verified. Undefined Day Zero means the schedule is missing or out of date.
  verified: boolean;
  dayZero?: number | null;
  /** Weeks that the shared forecast covers. */
  horizon?: number;
  debt: string | null;
  dark: boolean;
  nav: NavigationProps;
};



function MobileRail({ nav }: Pick<Props, "nav">) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="icon-button menu-button" aria-label="Open modules"><Menu size={20} /></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content className="mobile-board" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">Parity modules</Dialog.Title>
          <Dialog.Close aria-label="Close modules" className="icon-button"><X size={18} /></Dialog.Close>
          <Switchboard {...nav} onNavigate={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function FlightStrip(props: Props) {
  const { companyId, companies, dark, nav } = props;
  const { isDemo, computed } = useSandbox();
  const grade = isDemo ? computed.scorecard.distressGrade : props.grade;
  const dayZero = isDemo ? computed.survival.adjustedDayZeroWeek : props.dayZero;
  const horizon = isDemo ? computed.forecast.weeks.length : props.horizon;
  const debt = isDemo ? computed.debt.after.totalDebt : props.debt;
  const [isDark, setDark] = useState(dark);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function toggleTheme() {
    const theme = isDark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    document.cookie = `helios-theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
    setDark(!isDark);
  }
  function change(id: string) {
    setError("");
    start(async () => {
      try {
        const result = await switchCompany(id);
        if (!result.ok) setError(result.error);
      } catch {
        setError("Unable to load this workspace.");
      }
    });
  }
  return (
    <header className="flight-strip">
      <MobileRail nav={nav} />
      <Link className="wordmark" href="/radar" aria-label="Parity Turnaround OS">
        <span className="parity-mark" aria-hidden />
        <span>Parity</span>
      </Link>
      {isDemo ? <PresetSelector companies={companies} change={change} /> : <div className="company-picker">
        <select aria-label="Active company" value={companyId ?? ""} disabled={pending || !companyId}
          onChange={(e) => change(e.target.value)}>
          {!companyId && <option value="">No company</option>}
          {companies.map((co) => <option key={co.id} value={co.id}>{co.name}</option>)}
          <option value="gensol-demo">Demo Sandbox</option>
        </select>
        <ChevronDown size={14} aria-hidden />
      </div>}
      {error && <button className="company-error" onClick={() => setError("")}>{error} ×</button>}
      <div className="telemetry">
        <div><span className="flight-label">Grade</span>
          <b className={`grade-chip ${grade ? gradeTone[grade] : "muted"}`}>{grade ?? "—"}</b>
        </div>
        <div><span className="flight-label">Day Zero</span>
          <b className={dayZero === undefined ? "muted" : dayZero === null ? "good" : "bad"}>{dayZero === undefined ? "—" : dayZero === null ? `>${horizon} wk` : `Week ${dayZero}`}</b>
        </div>
        <div><span className="flight-label">Total Debt</span>
          <b>{debt === null ? "—" : `₹${num(debt, isDemo && computed.debt.appliedPaydown ? 2 : 0)} Cr`}</b>
        </div>
        <div className="verified">
          <span className={`dot ${grade ? "good" : "watch"}`} />{isDemo ? "Demo" : grade ? "Verified" : props.verified ? "Partial" : "Incomplete"}
        </div>
      </div>
      <div className="flight-tools">
        <GuideDrawer />
        <button className="icon-button" onClick={toggleTheme} aria-label={isDark ? "Light mode" : "Dark mode"}>
          {isDark ? <Sun size={18} /> : <Moon size={17} />}
        </button>
        <Dialog.Trigger className="btn primary copilot-button" aria-label="Co-Pilot">
          <Sparkles size={15} aria-hidden /> <span>Co-Pilot</span> <kbd>⌘K</kbd>
        </Dialog.Trigger>
      </div>
    </header>
  );
}
