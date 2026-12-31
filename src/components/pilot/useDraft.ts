"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "@/lib/workspace";

export type DraftStatus = { saving: boolean; dirty: boolean; message: string; error: string };

/** A private plan stays a draft until it is saved. The server refuses a save that would replace a newer plan. */
export function useDraft<Plan extends object>(
  saved: { revision: number; plan: Plan }, send: (revision: number, plan: Plan) => Promise<ActionResult>,
) {
  const [draft, setDraft] = useState<{ revision: number; plan: Plan } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, start] = useTransition();

  function change(next: Partial<Plan>) {
    setMessage("");
    setError("");
    // Keep the revision this draft started from, so a save cannot replace a newer plan.
    setDraft(current => {
      const { revision, plan } = current ?? saved;
      return { revision, plan: { ...plan, ...next } };
    });
  }
  function save() {
    if (!draft || saving) return;
    start(async () => {
      try {
        const result = await send(draft.revision, draft.plan);
        if (!result.ok) return setError(result.error);
        setMessage("Plan saved");
        // A change made while saving stays unsaved, on top of the new revision.
        setDraft(current => current === draft ? null : current && { ...current, revision: draft.revision + 1 });
      } catch { setError("Could not save the plan. Check your connection and try again."); }
    });
  }
  return { plan: (draft ?? saved).plan, change, save, status: { saving, dirty: draft !== null, message, error } satisfies DraftStatus };
}
