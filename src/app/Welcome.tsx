"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { AccountFooter } from "@/components/pilot/AccountFooter";
import { ByokModal } from "@/components/pilot/ByokModal";
import { useSandbox } from "@/sandbox/SandboxProvider";
import { presetIds, type PresetId } from "@/sandbox/types";
import { switchCompany } from "./actions/company";
import styles from "./welcome.module.css";

const cases = {
  "sample-ev": ["Sample EV & Solar Co.", "Heavy borrowing and a looming cash shortfall."],
  "kova-consumer": ["Kova Consumer Goods", "Cash tied up in stock and unpaid invoices."],
  "verve-precision": ["Verve Precision Mfg", "Costly machinery and weak project returns."],
};

function RailPreview({ restored = false }: { restored?: boolean }) {
  return <svg viewBox="0 0 152 50" width="136" height="44" aria-hidden="true">
    <path d="M1 25H151" stroke="var(--bronze)"/>
    {(restored ? [12, 8, 16, 10, 14, 9] : [41, 36, 16, 30, 13, 39]).map((y, i) =>
      <g key={i} transform={"translate(" + (16 + i * 24) + " 0)"}>
        <path d="M0 3V47" stroke="var(--ink)" strokeWidth="2"/>
        <path d="M-6 4V47M6 4V47" stroke="var(--bronze)" strokeWidth="3" strokeDasharray="1 4"/>
        <rect x="-9" y={y - 4} width="18" height="8" fill="var(--bronze)" stroke="var(--ink)"/>
        <circle cy={y} r="3" fill={y < 25 ? "var(--good)" : y < 34 ? "var(--watch)" : "var(--bad)"} stroke="var(--paper)"/>
      </g>)}
  </svg>;
}

export function Welcome({ email, privateActive }: { email?: string; privateActive: boolean }) {
  const { activePresetId, switchPreset } = useSandbox();
  const [choice, choose] = useState<PresetId>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const selected = choice ?? activePresetId;
  async function launch() {
    setBusy(true);
    try {
      switchPreset(selected);
      if (privateActive) {
        const result = await switchCompany("gensol-demo");
        if (!result.ok) throw new Error();
      }
      router.push("/radar");
    } catch { setBusy(false); setError("Could not open the sandbox. Please retry."); }
  }
  return <div className={styles.welcome}>
    <header>
      <div className={styles.brand}><span className="parity-mark" />Parity</div>
      <span className={styles.tag}>CORPORATE TURNAROUND · EQUILIBRIUM ENGINE</span>
      <ByokModal />
      <AccountFooter email={email} />
    </header>
    <main>
      <h1>Plan a turnaround</h1>
      <div className={styles.legend}>
        <section>
          <RailPreview />
          <h2><span>01</span>Spot Misalignment</h2>
          <p>The Precision Datum Rail tracks six financial pillars. Distressed faders drop below the Parity Line.</p>
        </section>
        <section>
          <svg width="136" height="44" viewBox="0 0 152 50" aria-hidden="true" stroke="var(--bronze)" fill="none">
            <path d="M1 46H151M1 5V46M1 25H151" strokeDasharray="3 3"/>
            <path d="M1 19L23 25 47 20 72 30 98 35 123 43 150 40" stroke="var(--bad)" strokeWidth="2"/>
            <path d="M1 19L23 25 47 20 72 22 98 13 123 16 150 4" stroke="var(--good)" strokeWidth="2"/>
            <circle cx="47" cy="20" r="3.5" fill="var(--paper)" />
          </svg>
          <h2><span>02</span>Run the Turnaround</h2>
          <p>Free up cash for 13 weeks, exit weak projects and renegotiate loan terms to meet covenants.</p>
        </section>
        <section>
          <RailPreview restored />
          <h2><span>03</span>Restore Parity</h2>
          <p>Watch the faders glide above the Parity Datum. Export your live Board Dossier as PDF or XLSX.</p>
        </section>
      </div>
      <div className={styles.paths}>
        <section>
          <small>NO ACCOUNT REQUIRED</small>
          <h2>Explore Demo Sandbox</h2>
          <fieldset disabled={busy}><legend className="sr-only">Choose a demo company</legend>
            {presetIds.map(id => <label key={id}>
              <input type="radio" name="preset" checked={selected === id} onChange={() => choose(id)} />
              <span><b>{cases[id][0]}</b>{cases[id][1]}</span>
            </label>)}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button className="btn primary" disabled={busy} onClick={launch}>{busy ? "Opening…" : "Launch Sandbox"} <ArrowRight size={16}/></button>
        </section>
        <section>
          <small><LockKeyhole size={12}/> PRIVATE WORKSPACE</small>
          <h2>Analyze Your Own Company</h2>
          <p>Upload statements and ledgers to Data Hub. Review each figure before it enters your private profile.</p>
          <div className={styles.formats}>PDF &nbsp; / &nbsp; XLSX &nbsp; / &nbsp; CSV</div>
          <Link className="btn" href={email ? "/data" : "/login?next=/data"}>{email ? "Open Data Hub" : "Sign in to continue"} <ArrowRight size={16}/></Link>
        </section>
      </div>
    </main>
    <footer><span className="eyebrow">Parity · 1.1</span><Link href="/radar">Skip to Radar <ArrowRight size={14}/></Link></footer>
  </div>;
}
