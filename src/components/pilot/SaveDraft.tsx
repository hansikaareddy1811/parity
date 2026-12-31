import { Save } from "lucide-react";
import type { DraftStatus } from "./useDraft";

/** Demo edits are kept as they are made. A private plan needs an explicit save. */
export function SaveDraft({ demo, status, onSave }: { demo: boolean; status: DraftStatus; onSave: () => void }) {
  return <div className="save-draft">
    <span role="status" className={status.error ? "bad" : "muted"}>
      {status.error || (demo ? "Saved in this browser" : status.saving ? "Saving…" : status.dirty ? "Unsaved changes" : status.message)}
    </span>
    {!demo && <button type="button" className="btn primary" disabled={!status.dirty || status.saving} onClick={onSave}>
      <Save size={14} aria-hidden /> Save plan
    </button>}
  </div>;
}
