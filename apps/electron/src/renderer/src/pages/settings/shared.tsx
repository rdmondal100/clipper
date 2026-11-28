import { useState, type ReactNode } from "react";
import { Check, LoaderCircle } from "lucide-react";
import type { Result } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ErrorAlert } from "../../components/ErrorAlert";
import { strings } from "../../lib/strings";

// SPEC-155 R11: an explicit Save per form, its error next to it, and a short "Saved"
function useSave() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  async function run(action: () => Promise<Result>) {
    setSaving(true);
    setError(undefined);
    setSaved(false);
    try {
      const result = await action();
      if (result.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      } else {
        setError(result.message);
      }
      return result.ok;
    } catch {
      setError(strings.errors.unexpected);
      return false;
    } finally {
      setSaving(false);
    }
  }

  return { saving, error, saved, run, setError };
}

function SaveBar({ saving, saved, error, onSave, disabled }: { saving: boolean; saved: boolean; error?: string; onSave: () => void; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-3">
        <Button onClick={onSave} disabled={saving || disabled}>
          {saving ? <LoaderCircle className="animate-spin" /> : null}
          {saving ? strings.common.saving : strings.common.save}
        </Button>
        {saved ? (
          <span className="flex items-center gap-1 text-sm text-emerald-600">
            <Check className="size-4" />
            {strings.settings.saved}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function FormField({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

// a short random id for a new provider; the id names its key (SPEC-110 R5) and never changes
function newProviderId(kind: string) {
  return `${kind}-${Math.random().toString(36).slice(2, 8)}`;
}

export { FormField, newProviderId, SaveBar, useSave };
