"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./IntroReveal.module.css";

// Run before the dashboard is parsed. A CSSOM rule reveals the panels without
// changing the markup React hydrates. Even a click before hydration can skip.
const play = `(() => {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const root = document.currentScript.parentElement;
  const sheet = document.currentScript.previousElementSibling.sheet;
  try {
    if (motion.matches || sessionStorage.getItem("parity:intro-seen") !== null) return;
    sessionStorage.setItem("parity:intro-seen", "1");
  } catch { return; }

  root.revealDone = new Promise(resolve => {
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    const finish = () => {
      events.abort();
      sheet.disabled = true;
      resolve();
    };
    window.addEventListener("click", finish, options);
    window.addEventListener("keydown", finish, options);
    window.addEventListener("pagehide", finish, options);
    motion.addEventListener("change", finish, options);
    const panel = root.firstElementChild;
    panel.addEventListener("animationend", finish, options);
    panel.addEventListener("animationcancel", finish, options);
    // A user stylesheet can disable animation entirely. Check after styles load
    // so a slow first paint never cuts short the actual panel travel.
    window.addEventListener("load", () => {
      if (!panel.getAnimations().length) finish();
    }, options);
    sheet.insertRule("#parity-intro { display: grid }");
  });
})();`;

export function IntroReveal() {
  const root = useRef<HTMLDivElement & { revealDone?: Promise<void> }>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // A skipped or already completed reveal unmounts on the first microtask.
    void Promise.resolve(root.current?.revealDone).then(() => setDone(true));
  }, []);

  if (done) return null;
  return (
    <div ref={root} id="parity-intro" className={styles.reveal} aria-hidden="true">
      <div className={styles.left} />
      <div className={styles.right} />
      <div className={styles.lockup}>
        <span className={styles.wordmark}>Parity</span>
        <span className={styles.subtitle}>CORPORATE TURNAROUND · EQUILIBRIUM ENGINE</span>
        <span className={styles.progress} />
      </div>
      <style />
      <script dangerouslySetInnerHTML={{ __html: play }} />
    </div>
  );
}
