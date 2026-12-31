"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Eye, EyeOff, KeyRound, LoaderCircle, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  clearByok, getByokHeaders, isProvider, parseByok, providers, readByok, saveByok, subscribeByok, type Byok, type Provider,
} from "@/lib/byok";
import styles from "./ByokModal.module.css";

export const ByokScope = createContext<string | undefined>(undefined);

export function useByok() {
  const userId = useContext(ByokScope);
  const provider = useSyncExternalStore(
    notify => subscribeByok(userId, notify),
    () => readByok(userId)?.provider ?? null,
    () => null,
  );
  const model = useSyncExternalStore(
    notify => subscribeByok(userId, notify),
    () => readByok(userId)?.model ?? null,
    () => null,
  );
  return { userId, provider, model };
}

/** Pass a provider to open the form ready for that provider's key. */
export function ByokModal({ placement = "welcome", switchTo }: {
  placement?: "guide" | "data" | "chat" | "welcome"; switchTo?: Provider;
}) {
  const { provider, userId } = useByok();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const label = switchTo ? "Switch to " + providers[switchTo].label : provider ? "BYOK · " + providers[provider].label
    : placement === "data" ? "Add your own API key (BYOK)" : "AI Key (BYOK)";
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className={styles.trigger} data-place={placement} type="button">
      {provider && !switchTo ? <span className="dot good" /> : <KeyRound size={14} aria-hidden />}
      {placement === "guide" ? "Configure AI Key (BYOK)" : label}
    </Dialog.Trigger>
    {open && <KeyForm userId={userId} close={close} switchTo={switchTo} />}
  </Dialog.Root>;
}

function KeyForm({ userId, close, switchTo }: { userId?: string; close: () => void; switchTo?: Provider }) {
  const [form, setForm] = useState<Byok>(() => {
    const saved = readByok(userId);
    const provider = switchTo ?? "groq";
    return saved && (!switchTo || saved.provider === switchTo) ? saved
      : { provider, model: providers[provider].model, apiKey: "" };
  });
  const [shown, show] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  const [testing, setTesting] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeByok(userId, () => {
      active.current?.abort();
      close();
    });
    return () => { unsubscribe(); active.current?.abort(); };
  }, [userId, close]);

  function edit(patch: Partial<Byok>) {
    active.current?.abort();
    setTesting(false);
    setResult(undefined);
    setForm({ ...form, ...patch });
  }
  function fail(message: string) { setResult({ ok: false, message }); }
  function validate() {
    const draft = parseByok(form);
    if (!draft) fail("Enter a model name and a valid API key without spaces.");
    return draft;
  }
  async function test() {
    const draft = validate();
    if (!draft || testing) return;
    const current = new AbortController();
    active.current = current;
    setTesting(true);
    setResult(undefined);
    try {
      const response = await fetch("/api/ai/test", {
        method: "POST", headers: getByokHeaders(userId, draft), redirect: "error",
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(18_000)]),
      });
      const data = await response.json();
      if (!current.signal.aborted) setResult({ ok: response.ok && data.ok === true,
        message: typeof data.message === "string" ? data.message : "Could not verify connection." });
    } catch {
      if (!current.signal.aborted) fail("Request timed out reaching " + providers[draft.provider].label + ". Please retry.");
    } finally { if (!current.signal.aborted) setTesting(false); }
  }

  return <Dialog.Portal>
    <Dialog.Overlay className={"veil " + styles.shade} />
    <Dialog.Content className={styles.modal} aria-label="Configure AI key">
      <div className="drawer-header">
        <Dialog.Title>AI Key (BYOK)</Dialog.Title>
        <Dialog.Close className="icon-button" aria-label="Close API key settings"><X size={18} /></Dialog.Close>
      </div>
      <Dialog.Description>Stored in your browser only. Sent directly per request, never saved to our database. Cleared automatically on sign out.</Dialog.Description>
      <form autoComplete="off" onSubmit={e => {
        e.preventDefault();
        const draft = validate();
        if (draft && !saveByok(draft, userId)) fail("Enable browser storage to save a key.");
      }}>
        <label>Provider
          <select value={form.provider} onChange={e => {
            const provider = e.target.value;
            if (isProvider(provider)) {
              show(false);
              edit({ provider, model: providers[provider].model, apiKey: "" });
            }
          }}>
            {Object.entries(providers).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
          </select>
        </label>
        <label>Model<input autoCapitalize="none" spellCheck={false} value={form.model} onChange={e => edit({ model: e.target.value })} /></label>
        <div className={styles.secret}>
          <label>API key<input type={shown ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" spellCheck={false}
            value={form.apiKey} onChange={e => edit({ apiKey: e.target.value })} /></label>
          <button className="icon-button" type="button" aria-label={shown ? "Hide API key" : "Show API key"} onClick={() => show(!shown)}>
            {shown ? <EyeOff size={16}/> : <Eye size={16}/>}
          </button>
        </div>
        {result && <p role="status" className={result.ok ? "good" : "bad"}>{result.message}</p>}
        <div className={styles.controls}>
          <button className="btn" type="button" disabled={testing} onClick={test}>
            {testing && <LoaderCircle size={14} className="animate-spin" />}Test Connection
          </button>
          <button className="btn" type="button" onClick={() => {
            if (!clearByok(userId)) fail("Could not clear browser storage.");
          }}>Clear Key</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </Dialog.Content>
  </Dialog.Portal>;
}
