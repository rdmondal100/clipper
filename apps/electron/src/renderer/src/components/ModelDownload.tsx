import { CheckCircle2, Download, LoaderCircle, X } from "lucide-react";
import type { WhisperModel } from "@shared/languages";
import { formatGb, WHISPER_MODEL_FILES } from "@shared/whisperModels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ErrorAlert } from "./ErrorAlert";
import { api } from "../lib/api";
import { strings } from "../lib/strings";
import { useModelsStore } from "../store/modelsStore";

// SPEC-155 R21.3 / R23: install one whisper model, with progress, cancel and the error
function ModelDownload({ model, installed }: { model: WhisperModel; installed: boolean }) {
  const state = useModelsStore((store) => store.downloads[model]);

  if (installed) {
    return (
      <Badge variant="secondary" className="gap-1">
        <CheckCircle2 className="size-3.5 text-emerald-600" />
        {strings.models.installed}
      </Badge>
    );
  }

  if (state?.status === "downloading" || state?.status === "verifying") {
    const percent = state.status === "downloading" ? Math.floor((state.receivedBytes / state.totalBytes) * 100) : 100;
    return (
      <div className="flex w-full max-w-sm flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Progress value={percent} className="h-2 flex-1" />
          {state.status === "downloading" ? (
            <Button size="icon-sm" variant="ghost" aria-label={strings.models.cancel} onClick={() => void api.invoke("model:cancel-download", { model })}>
              <X />
            </Button>
          ) : null}
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {state.status === "downloading" ? (
            `${percent}% · ${strings.models.progress(formatGb(state.receivedBytes), formatGb(state.totalBytes))}`
          ) : (
            <>
              <LoaderCircle className="size-3 animate-spin" />
              {strings.models.verifying}
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button size="sm" variant="outline" onClick={() => void api.invoke("model:download", { model })}>
        <Download />
        {strings.models.download(formatGb(WHISPER_MODEL_FILES[model].sizeBytes))}
      </Button>
      {state?.status === "failed" ? <ErrorAlert>{state.message}</ErrorAlert> : null}
      {state?.status === "cancelled" ? <p className="text-xs text-muted-foreground">{strings.models.cancelled}</p> : null}
    </div>
  );
}

export { ModelDownload };
