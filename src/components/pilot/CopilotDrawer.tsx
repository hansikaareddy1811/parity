"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, ArrowUpRight, ArrowUp, RotateCcw, Sparkles, Square, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCopilot } from "@/ai/copilot-chat";
import { modules, parseReply, proposalHref, type Proposal } from "@/ai/copilot-reply";
import { executivePrompts, sandboxCopilot, sandboxPrompts } from "@/ai/sandbox-copilot";
import { useSandbox } from "@/sandbox/SandboxProvider";
import type { ComputedSandboxState } from "@/sandbox/types";
import { ByokModal } from "./ByokModal";
import styles from "./CopilotDrawer.module.css";

const prompts = [
  "What drives my distress grade?",
  "When will we run out of cash?",
  "Which projects should I review?",
  "Which loan covenants are breached?",
];

function Reply({ text, demo, propose }: { text: string; demo: boolean; propose: (value: Proposal) => void }) {
  return text.split("\n\n").map((claim, index) => {
    const { lead, bullets, actions, proposals, sources } = parseReply(claim);
    // One link per record type. The full list keeps every field, page and value.
    const records = [...new Map(sources.filter(source => source.href).map(source => [source.label, source])).values()];
    const inline = demo && sources.length <= 3;
    return (
      <div className={styles.claim} key={index}>
        <p>{lead}</p>
        {bullets.length > 0 && <ul className={styles.bullets}>{bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}</ul>}
        {proposals.map(({ value, label }) => <button type="button" key={label} className={"btn " + styles.proposal}
          onClick={() => propose(value)}>{label}<ArrowRight size={14} aria-hidden /></button>)}
        {actions.length > 0 && <div className={styles.steps}>
          <h4 className="eyebrow">Suggested next steps</h4>
          <ul>{actions.map(({ key, reason }) => <li key={key}>
            <Dialog.Close asChild><Link href={modules[key][0]}>{modules[key][1]} →</Link></Dialog.Close>
            <span>{reason}</span>
          </li>)}</ul>
        </div>}
        {records.length > 0 && <div className={styles.records} role="group" aria-label="Open source records">
          {records.map(({ label, href }) => <Dialog.Close asChild key={label}><Link href={href!}>{label}</Link></Dialog.Close>)}
        </div>}
        {inline && sources.map(source => <p key={source.text} className={styles.source}>[Source: {source.text}]</p>)}
        {!inline && sources.length > 0 && (
          <details>
            <summary>Sources · {sources.length}</summary>
            {sources.map(source => <p key={source.text}>[Source: {source.text}]</p>)}
          </details>
        )}
        {lead.includes("verified financial profile") && <Dialog.Close asChild><Link href="/data">Review in Data Hub</Link></Dialog.Close>}
      </div>
    );
  });
}

export function CopilotDrawer({ children, companyId, revision }: { children: ReactNode; companyId?: string; revision?: string }) {
  const [open, setOpen] = useState(false);
  const sandbox = useSandbox();
  const router = useRouter();
  const returnFocus = useRef<HTMLElement | null>(null);
  // Fill the simulator with the proposed terms. Saving a scenario or an exit stays a separate decision.
  function propose(value: Proposal) {
    setOpen(false);
    if (sandbox.isDemo && value.kind === "extend") {
      sandbox.updateDebtControls({
        rateReductionBps: value.bps, tenureExtensionMonths: value.months, applyFreedCash: false, loanId: value.loan ?? null,
      });
      router.push("/debt");
    } else router.push(proposalHref(value) + "&at=" + Date.now());
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.repeat && !document.querySelector('[role="dialog"]:not(.copilot)')) {
        e.preventDefault();
        if (!open && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
          returnFocus.current = document.activeElement;
        }
        setOpen(!open);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open]);

  function restoreFocus(event: Event) {
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (previous?.isConnected) {
      event.preventDefault();
      previous.focus({ preventScroll: true });
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      {children}
      {sandbox.isDemo
        ? <SandboxChat key={JSON.stringify([sandbox.activePresetId, sandbox.year, sandbox.resetVersion])}
            computed={sandbox.computed} open={open} restoreFocus={restoreFocus} propose={propose} />
        : <VerifiedChat companyId={companyId} revision={revision} open={open} restoreFocus={restoreFocus} propose={propose} />}
    </Dialog.Root>
  );
}

type PanelProps = { open: boolean; restoreFocus: (event: Event) => void; propose: (value: Proposal) => void };
type VerifiedClient = ReturnType<typeof useCopilot>;
type ChatClient = Pick<VerifiedClient, "messages" | "enabled" | "pending" | "submit" | "clear"> &
  Partial<Pick<VerifiedClient, "connection" | "retry" | "error">> & { stop: () => void; earlier?: ReadonlySet<string> };

function VerifiedChat(props: PanelProps & { companyId?: string; revision?: string }) {
  const chat = useCopilot(props.companyId, props.open, props.revision);
  return <Panel {...props} chat={chat} />;
}

// Keep a conversation bound to one demo year. Answers given before a control changed are labelled. Only the verified workspace mounts the network client.
function SandboxChat({ computed, ...props }: PanelProps & { computed: ComputedSandboxState }) {
  const [turns, setTurns] = useState<{ question: string; chunks: string[]; controls: string }[]>([]);
  const [visible, setVisible] = useState<number | null>(null);
  const pending = visible !== null;
  const latest = turns.at(-1);
  const { survivalControls, projectDecisions, debtControls } = computed.overlay;
  const controls = JSON.stringify([survivalControls, projectDecisions, debtControls]);
  useEffect(() => {
    if (!pending || !latest) return;
    const timer = window.setInterval(() => {
      setVisible(n => n === null || n >= latest.chunks.length ? null : n + Math.ceil(latest.chunks.length / 90));
    }, 15);
    return () => window.clearInterval(timer);
  }, [pending, latest]);

  function submit(input: string) {
    const question = input.trim();
    if (!question || pending) return;
    const answer = sandboxCopilot(question, computed.workspace, computed, turns.slice(-4).map(turn => turn.question));
    // Reveal complete source labels together, including the closing bracket.
    const chunks = answer.match(/\[(?:Source|Action|Scenario): [^\]]+\]\s*|\S+\s*/g) ?? [answer];
    setTurns(previous => [...previous, { question, chunks, controls }]);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setVisible(1);
  }
  const messages: VerifiedClient["messages"] = turns.flatMap(({ question, chunks }, i) => [
    { id: "q" + i, role: "user", parts: [{ type: "text", text: question }] },
    { id: "a" + i, role: "assistant", parts: [{ type: "text", text:
      (pending && i === turns.length - 1 ? chunks.slice(0, visible) : chunks).join("") }] },
  ]);
  return <Panel {...props} demoName={computed.workspace.company.name} chat={{
    messages, enabled: !pending, pending, submit,
    earlier: new Set(turns.flatMap((turn, i) => turn.controls === controls ? [] : ["a" + i])),
    stop: () => setVisible(null),
    clear: () => { setTurns([]); setVisible(null); },
  }} />;
}

function Panel({ open, restoreFocus, propose, companyId, demoName, chat }: PanelProps & {
  companyId?: string; demoName?: string; chat: ChatClient;
}) {
  const demo = demoName !== undefined;
  const [prompt, setPrompt] = useState("");
  const thread = useRef<HTMLDivElement>(null);
  const { connection, enabled, messages, pending } = chat;
  useEffect(() => {
    const view = thread.current;
    if (!open || !view) return;
    // Keep the latest question at the top, so a long answer is read from its first line.
    const asked = [...view.querySelectorAll<HTMLElement>('[data-role="user"]')].at(-1);
    view.scrollTop = asked ? view.scrollTop + asked.getBoundingClientRect().top - view.getBoundingClientRect().top : 0;
  }, [messages, pending, open]);
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="veil" />
      <Dialog.Content className="copilot" onCloseAutoFocus={restoreFocus}>
        <div className="drawer-header">
          <Sparkles size={20} />
          <Dialog.Title>Co-Pilot</Dialog.Title>
          <ByokModal placement="chat" />
          <Dialog.Close className="icon-button" aria-label="Close Co-Pilot"><X size={20} /></Dialog.Close>
        </div>
        <Dialog.Description>
          {demo ? <><span className="dot good" /> Sandbox · Browser local</> :
            connection ? <><span className={"dot " + (connection.ok ? "good" : "watch")} /> {connection.provider === "ollama"
            ? "Ollama · Local" : connection.provider === "local" ? "Verified records · Local" : connection.provider
              ? connection.provider + " · Cloud" : "Connection unavailable"}</> : "Checking connection…"}
        </Dialog.Description>
        <div className={styles.thread} ref={thread}>
          {!demo && !companyId && <p className={styles.notice}>Confirm a profile in Data Hub to ask a question.</p>}
          {connection && !connection.ok && (
            <div role="status" className={styles.notice}>
              <p>{connection.message}</p>
              <button className="btn" onClick={chat.retry}><RotateCcw size={13} /> Retry</button>
            </div>
          )}
          {(demo || !messages.length) && (
            <>
              <h3 className={demo ? styles.company : undefined}>{demoName ?? "Ask about your company"}</h3>
              <div className={demo ? styles.chips : "prompt-list"}>
                {[...(messages.length ? [] : executivePrompts), ...(demo ? sandboxPrompts : prompts)].map((item) => (
                  <button type="button" key={item} disabled={!enabled} onClick={() => chat.submit(item)}>
                    {item}<ArrowUpRight size={16} />
                  </button>
                ))}
              </div>
            </>
          )}
          <div role="log" aria-label="Co-Pilot conversation" aria-busy={pending}>
            {messages.map((message) => (
              <article key={message.id} className={styles.message} data-role={message.role}>
                <div className="eyebrow muted">{message.role === "user" ? "You" : "Co-Pilot"}
                  {chat.earlier?.has(message.id) && <span className={styles.earlier}>Before your latest control changes</span>}</div>
                {message.parts.map((part, i) => part.type !== "text" ? null : message.role === "user"
                  ? <p key={i}>{part.text}</p> : <Reply key={i} text={part.text} demo={demo} propose={propose} />)}
              </article>
            ))}
            {pending && !demo && <p className="muted" role="status">Checking verified records…</p>}
            {chat.error && (
              <div className={styles.notice} role="alert">
                <p>Unable to answer. Refresh the active company or recheck the connection.</p>
                <button className="btn" onClick={chat.retry}>Check connection</button>
              </div>
            )}
          </div>
        </div>
        <form className={styles.composer} onSubmit={(event) => {
          event.preventDefault();
          if (enabled && prompt.trim()) {
            chat.submit(prompt);
            setPrompt("");
          }
        }}>
          <p className="muted">{demo ? "Based on your current demo scenario. Questions stay in this browser." :
            connection?.ok && connection.provider !== "ollama"
            ? "Your question and relevant verified facts are sent to " + connection.provider + "."
            : "Each answer uses the current verified profile."}</p>
          <div>
            <textarea aria-label="Question for Co-Pilot" maxLength={1200} rows={2} value={prompt}
              placeholder="Ask about a figure or decision…" onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            {pending
              ? <button type="button" className="btn primary" onClick={() => void chat.stop()}
                  aria-label={demo ? "Show full response" : "Stop response"}><Square size={15} /></button>
              : <button className="btn primary" disabled={!enabled || !prompt.trim()} aria-label="Send question"><ArrowUp size={17} /></button>}
          </div>
          {messages.length > 0 && <button type="button" disabled={pending} onClick={chat.clear}>Clear conversation</button>}
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
