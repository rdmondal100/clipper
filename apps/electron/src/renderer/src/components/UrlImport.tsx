import { useState } from "react";
import { Download, FileVideo, LoaderCircle, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api } from "../lib/api";
import { strings } from "../lib/strings";
import { useImportStore } from "../store/importStore";
import { ErrorAlert } from "./ErrorAlert";

const MB = 1024 ** 2;

// R6: the same rule main's IPC schema enforces, checked here so the button can explain itself
function isWebUrl(text: string) {
  try {
    const url = new URL(text.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// SPEC-190: paste a link, confirm the rights, download into the project-to-be
function UrlImport() {
  const current = useImportStore((store) => store.current);
  const [url, setUrl] = useState(current?.url ?? "");
  const [rights, setRights] = useState(false);
  const [error, setError] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const [updateNote, setUpdateNote] = useState<string>();
  const running = current?.status === "downloading" || current?.status === "finishing";
  const validUrl = isWebUrl(url);

  async function download() {
    if (!validUrl || !rights) return;
    setError(undefined);
    setUpdateNote(undefined);
    const started = await api.invoke("import:start", { url: url.trim(), rightsConfirmed: true });
    if (!started.ok) setError(started.message);
  }

  async function update() {
    setUpdating(true);
    setUpdateNote(undefined);
    const result = await api.invoke("import:update-downloader");
    setUpdating(false);
    if (result.ok) setUpdateNote(result.message);
    else setError(result.message);
  }

  if (current?.status === "done") {
    return (
      <div className="flex items-center gap-4 rounded-xl border-2 border-dashed border-border p-5">
        <FileVideo className="size-8 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={current.title}>
            {current.title || strings.urlImport.untitled}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {current.url} · {strings.urlImport.received(current.sizeBytes / MB)}
          </p>
        </div>
        <Button variant="outline" onClick={() => void api.invoke("import:cancel", { importId: current.id })}>
          {strings.urlImport.remove}
        </Button>
      </div>
    );
  }

  const failed = current?.status === "failed" ? current : undefined;

  return (
    <div className="flex flex-col gap-3 rounded-xl border-2 border-dashed border-border p-5">
      <p className="text-xs text-muted-foreground">{strings.urlImport.hint}</p>
      <div className="flex gap-2">
        <Input
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={strings.urlImport.placeholder}
          disabled={running}
          aria-invalid={url.trim() !== "" && !validUrl ? true : undefined}
          aria-label={strings.newProject.fromLink}
        />
        {running ? (
          <Button variant="outline" onClick={() => void api.invoke("import:cancel", { importId: current.id })}>
            <X />
            {strings.urlImport.cancel}
          </Button>
        ) : (
          <Button disabled={!validUrl || !rights} onClick={() => void download()}>
            <Download />
            {strings.urlImport.download}
          </Button>
        )}
      </div>
      {url.trim() !== "" && !validUrl ? <p className="text-xs text-destructive">{strings.urlImport.badUrl}</p> : null}

      {/* R1: required for every import */}
      <label className="flex items-start gap-2.5 text-sm">
        <Checkbox checked={rights} onCheckedChange={(checked) => setRights(checked === true)} disabled={running} className="mt-0.5" />
        <span className="flex flex-col gap-1">
          {strings.urlImport.rights}
          <span className="text-xs text-muted-foreground">{strings.urlImport.rightsHint}</span>
        </span>
      </label>
      {validUrl && !rights && !running ? <p className="text-xs text-muted-foreground">{strings.urlImport.needRights}</p> : null}

      {running ? (
        <div className="flex flex-col gap-1.5">
          <Progress value={current.status === "downloading" && current.fraction !== undefined ? current.fraction * 100 : null} />
          <p className="truncate text-xs text-muted-foreground">
            {current.title ? `${current.title} · ` : ""}
            {current.status === "finishing"
              ? strings.urlImport.finishing
              : current.receivedBytes > 0
                ? strings.urlImport.received(current.receivedBytes / MB, current.totalBytes ? current.totalBytes / MB : undefined)
                : strings.urlImport.downloading}
          </p>
        </div>
      ) : null}

      {current?.status === "cancelled" ? <p className="text-xs text-muted-foreground">{strings.urlImport.cancelled}</p> : null}

      {failed ? (
        <ErrorAlert>
          <div className="flex flex-col items-start gap-2">
            <span>{failed.message}</span>
            {/* R4 */}
            {failed.canUpdate ? (
              <Button variant="outline" size="sm" disabled={updating} onClick={() => void update()}>
                {updating ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                {updating ? strings.urlImport.updating : strings.urlImport.update}
              </Button>
            ) : null}
          </div>
        </ErrorAlert>
      ) : null}
      {updateNote ? <p className="text-xs text-muted-foreground">{updateNote}</p> : null}
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
    </div>
  );
}

export { isWebUrl, UrlImport };
