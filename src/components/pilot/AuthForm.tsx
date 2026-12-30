"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import styles from "./auth.module.css";

export function AuthForm({ mode, google }: { mode: "login" | "signup"; google: boolean }) {
  const signup = mode === "signup";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    try {
      if (!event) {
        const result = await authClient.signIn.social({ provider: "google", callbackURL: "/data" });
        if (result.error) setError("Google sign-in failed. Try again or use email.");
        return;
      }
      const form = new FormData(event.currentTarget);
      const email = String(form.get("email")).trim();
      const password = String(form.get("password"));
      const name = String(form.get("name") ?? "").trim();
      if (signup && !name) return setError("Enter your name.");
      if (signup && password !== form.get("confirm")) return setError("The passwords do not match.");
      const credentials = { email, password, callbackURL: "/data" };
      const result = signup ? await authClient.signUp.email({ ...credentials, name })
        : await authClient.signIn.email(credentials);
      if (result.error) {
        if (result.error.status === 429) return setError("Too many attempts. Wait a minute and try again.");
        if (result.error.status >= 500) return setError("Account access is unavailable. Try again later.");
        return setError(signup ? "Could not create your account. Check the details or try signing in."
          : "Check your email and password, then try again.");
      }
      window.location.replace("/data");
    } catch { setError("Could not connect. Check your connection and try again."); }
    finally { setPending(false); }
  }
  return <main className={styles.page}>
    <header>
      <Link href="/radar" className={styles.brand}><span className="parity-mark" />Parity</Link>
      <span className="eyebrow"><LockKeyhole size={13} /> Private workspace</span>
    </header>
    <div className={styles.frame}>
      <div className={styles.intro}>
        <div className="eyebrow muted">Parity / Account</div>
        <h1>{signup ? "Create your account" : "Sign in to Parity"}</h1>
        <p>{signup ? "Set up a private workspace for your company’s financial records." :
          "Open your company profiles, verified statements and saved scenarios."}</p>
      </div>
      <form onSubmit={submit}>
        <fieldset disabled={pending}>
          {signup && <label>Full name<input name="name" autoComplete="name" maxLength={100} required /></label>}
          <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
          <label>Password<input name="password" type="password" minLength={signup ? 8 : 1} maxLength={128}
            autoComplete={signup ? "new-password" : "current-password"} required />
            {signup && <small>Use at least 8 characters.</small>}
          </label>
          {signup && <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required /></label>}
          {error && <p role="alert" className="bad">{error}</p>}
          <button type="submit" className="btn primary">{pending ? "Please wait…" : signup ? "Create account" : "Sign in"}<ArrowRight size={16} /></button>
          {google && <button className="btn" type="button" onClick={() => submit()}>Continue with Google</button>}
        </fieldset>
        <p>{signup ? "Already have an account?" : "New to Parity?"}{" "}
          <Link href={signup ? "/login?next=/data" : "/signup?next=/data"}>{signup ? "Sign in" : "Create an account"}</Link>
        </p>
      </form>
    </div>
    <Link href="/radar" className={styles.demo}>Continue in Demo Sandbox <ArrowRight size={15} /></Link>
  </main>;
}
