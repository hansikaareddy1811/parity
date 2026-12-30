"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, LockKeyhole, Plus } from "lucide-react";
import { createCompany } from "@/app/actions/company";
import styles from "./data.module.css";

export function SignInPrompt() {
  return <section className={styles.account} id="private-company">
    <div className="eyebrow muted"><LockKeyhole size={14} /> Private workspace</div>
    <h2>Sign in to upload your own company</h2>
    <p>Keep your documents, reviewed figures and saved scenarios in your account. You can explore all three demo companies without signing in.</p>
    <div className={styles.inline}>
      <Link className="btn primary" href="/login?next=/data">Sign in <ArrowRight size={14} /></Link>
      <Link className="btn" href="/signup?next=/data">Create account</Link>
    </div>
  </section>;
}

export function CompanySetup({ expanded }: { expanded: boolean }) {
  const [shown, show] = useState(expanded);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    start(async () => {
      try {
        const result = await createCompany({
          name: form.get("company"), industry: form.get("sector"), fiscalYearEnd: form.get("yearEnd"), painPoints: [],
        });
        if (!result.ok) setError(result.error);
        else { router.replace("/data"); router.refresh(); }
      } catch { setError("Could not connect. Please try again."); }
    });
  }
  return <details className={styles.account} id="private-company" open={shown} onToggle={event => show(event.currentTarget.open)}>
    <summary><Plus size={16} /> Create a company</summary>
    {shown && <form onSubmit={submit}>
      <fieldset disabled={pending} className={styles.details}>
        <label>Company name<input required maxLength={120} name="company" /></label>
        <label>Industry<input required maxLength={120} name="sector" /></label>
        <label>Year end (MM-DD)<input required name="yearEnd" className="mono" defaultValue="03-31" /></label>
      </fieldset>
      {error && <p role="alert" className="bad">{error}</p>}
      <button className="btn primary" disabled={pending}>{pending ? "Creating…" : "Create company"}<ArrowRight size={14} /></button>
    </form>}
  </details>;
}
