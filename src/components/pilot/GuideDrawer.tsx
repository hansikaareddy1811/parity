"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, CircleHelp, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { ByokModal } from "./ByokModal";
import styles from "./GuideDrawer.module.css";

const modules = [
  ["00 DATA", "Import ledgers and confirm your figures."],
  ["01 RADAR", "Find the ratios behind each warning."],
  ["02 SURVIVAL", "Test cash flows over the next 13 weeks."],
  ["03 CAPITAL", "Compare returns and choose project exits."],
  ["04 DEBT LAB", "Test loan terms and check covenants."],
  ["05 DOSSIER", "Export the current plan to PDF or Excel."],
];

export function GuideDrawer() {
  const { isDemo, resetSandbox, year } = useSandbox();
  return <Dialog.Root>
    <Dialog.Trigger className="icon-button" aria-label="Help" title="Guide to Parity"><CircleHelp size={18}/></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="veil"/>
      <Dialog.Content className={styles.guide}>
        <div className="drawer-header">
          <Dialog.Title>Guide to Parity</Dialog.Title>
          <Dialog.Close className="icon-button" aria-label="Close guide"><X size={20}/></Dialog.Close>
        </div>
        <h3>Reading the Datum Rail</h3>
        <Dialog.Description>Select a fader or its card in Radar to see the inputs, distance from parity and next action. On rescue, the faders sweep up, then settle at the measured values.</Dialog.Description>
        <div className={styles.key}>
          {["Healthy", "Watch", "Distressed"].map((name, index) =>
            <div key={name}><span aria-hidden="true"/><b>{name}</b>{["Above Parity", "Below Parity", "Deep Deficit"][index]}</div>)}
        </div>
        <h3>Module map</h3>
        <dl>{modules.map(([title, text]) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
        <h3>Quick actions</h3>
        <ByokModal placement="guide"/>
        <Dialog.Close asChild><Link href="/" className={styles.action}>Back to Welcome Screen <ArrowRight size={15}/></Link></Dialog.Close>
        {isDemo && <Dialog.Close className={styles.action} onClick={resetSandbox} title={"Reset this company’s " + year + " simulation"}>
          Reset Demo Sandbox <RotateCcw size={14}/>
        </Dialog.Close>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
