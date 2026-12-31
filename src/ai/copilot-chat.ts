"use client";

import { getByokHeaders, subscribeByok } from "@/lib/byok";
import { useByok } from "@/components/pilot/ByokModal";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useState } from "react";
import type { AIStatus } from "./client";

type Connection = Pick<AIStatus, "ok" | "provider" | "message">;

const transport = new DefaultChatTransport({
  api: "/api/copilot",
  fetch: (url, options) => fetch(url, { ...options, redirect: "error" }),
  prepareSendMessagesRequest({ messages, body, headers }) {
    // Earlier questions resolve "that loan". Answers stay in the browser and are never evidence.
    const questions = messages.filter(message => message.role === "user")
      .map(message => message.parts.find(part => part.type === "text")?.text.trim() ?? "");
    const earlier = questions.slice(-5, -1).map(text => text.slice(0, 300).trim()).filter(Boolean);
    return { headers, body: { ...body, question: questions.at(-1), ...(earlier.length && { earlier }) } };
  },
});

export function useCopilot(companyId: string | undefined, open: boolean, revision?: string) {
  const {userId} = useByok();
  const [connection, setConnection] = useState<Connection>();
  const [checks, setChecks] = useState(0);
  const { messages, sendMessage, stop, status, error, clearError, setMessages } = useChat({
    transport, id: companyId + "-" + (revision ?? "initial"),
  });
  useEffect(() => subscribeByok(userId, () => {
    setConnection(undefined);
    setChecks(n => n + 1);
  }), [userId]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/copilot", { signal, cache: "no-store", redirect: "error", headers: getByokHeaders(userId) }).then(async (res) => {
      if (!res.ok) throw new Error();
      const next: Connection = await res.json();
      if (!signal.aborted) setConnection(next);
    }).catch(() => {
      if (!signal.aborted) setConnection({ ok: false, provider: "", message: "Connection check failed. Retry when online." });
    });
    return () => controller.abort();
  }, [open, checks, userId]);

  const pending = status === "submitted" || status === "streaming";
  const enabled = Boolean(connection?.ok && companyId && !pending);
  function submit(text: string) {
    if (!enabled || !text.trim()) return;
    void sendMessage({ text: text.trim() }, { headers: getByokHeaders(userId), body: { provider: connection?.provider, companyId } });
  }
  function retry() {
    clearError();
    setConnection(undefined);
    setChecks((n) => n + 1);
  }
  function clear() {
    setMessages([]);
    clearError();
  }
  return { connection, pending, enabled, messages, error, retry, submit, stop, clear };
}
