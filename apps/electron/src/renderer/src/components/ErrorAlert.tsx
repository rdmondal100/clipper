import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

// results from main ({ ok: false, message }) appear on the page that made the call (SPEC-140 Errors)
function ErrorAlert({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Alert variant="destructive">
      <CircleAlert />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export { ErrorAlert };
