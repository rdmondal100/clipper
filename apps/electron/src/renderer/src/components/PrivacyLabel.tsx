import { Cloud, ShieldCheck } from "lucide-react";
import type { Privacy } from "@shared/providers";
import { strings } from "../lib/strings";

// SPEC-110 R8: where the transcript goes, next to every LLM provider
function PrivacyLabel({ privacy }: { privacy: Privacy }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      {privacy.local ? <ShieldCheck className="mt-px size-3.5 shrink-0 text-emerald-600" /> : <Cloud className="mt-px size-3.5 shrink-0" />}
      <span>{privacy.local ? strings.privacyLocal : strings.privacyCloud(privacy.recipient)}</span>
    </p>
  );
}

export { PrivacyLabel };
