import { useState } from "react";
import { Check, Circle, KeyRound, LoaderCircle, Pencil, Plug, Plus, Trash2, X } from "lucide-react";
import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import type { LlmProviderConfig } from "@shared/schemas";
import type { Check as CheckResult, ConnectionReport, SettingsView } from "@shared/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PrivacyLabel } from "../../components/PrivacyLabel";
import { api } from "../../lib/api";
import { strings } from "../../lib/strings";
import { useSettingsStore } from "../../store/settingsStore";
import { FormField, newProviderId, useSave } from "./shared";

type Kind = LlmProviderConfig["kind"];
type Provider = SettingsView["llmProviders"][number];
const KINDS = Object.keys(strings.settings.kinds) as Kind[];
const LOCAL_CONTEXT = 8192;
const CLOUD_CONTEXT = 128_000;
const OLLAMA_URL = "http://localhost:11434";

function providerName(provider: LlmProviderConfig) {
  return provider.kind === "openai-compatible" ? provider.label : strings.settings.kinds[provider.kind];
}

function needsKey(kind: Kind) {
  return kind === "anthropic" || kind === "openai" || kind === "google";
}

// one form for adding and editing; the key is write-only (SPEC-110 R6)
function ProviderDialog({ view, provider, trigger }: { view: SettingsView; provider?: Provider; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>(provider?.kind ?? "ollama");
  const [label, setLabel] = useState(provider?.kind === "openai-compatible" ? provider.label : "");
  const [baseUrl, setBaseUrl] = useState(provider && "baseUrl" in provider ? provider.baseUrl : OLLAMA_URL);
  const [model, setModel] = useState(provider?.model ?? "");
  const [context, setContext] = useState(String(provider?.contextTokens ?? LOCAL_CONTEXT));
  const [key, setKey] = useState("");
  const save = useSave();
  const update = useSettingsStore((store) => store.update);
  const refresh = useSettingsStore((store) => store.refresh);

  function changeKind(next: Kind) {
    setKind(next);
    if (!provider) {
      setContext(String(next === "ollama" || next === "openai-compatible" ? LOCAL_CONTEXT : CLOUD_CONTEXT));
      setBaseUrl(next === "ollama" ? OLLAMA_URL : "");
    }
  }

  function config(id: string): LlmProviderConfig {
    const contextTokens = Number(context);
    if (kind === "ollama") return { id, kind, baseUrl, model: model.trim(), contextTokens };
    if (kind === "openai-compatible") return { id, kind, label: label.trim(), baseUrl, model: model.trim(), contextTokens };
    return { id, kind, model: model.trim(), contextTokens };
  }

  async function submit() {
    const id = provider?.id ?? newProviderId(kind);
    const others = view.settings.llm.providers.filter((item) => item.id !== id);
    const providers = provider ? view.settings.llm.providers.map((item) => (item.id === id ? config(id) : item)) : [...others, config(id)];
    const activeId = view.settings.llm.activeId ?? id; // the first provider is the one in use
    const ok = await save.run(async () => {
      const saved = await update({ llm: { providers, activeId } });
      if (!saved.ok || key.trim() === "") return saved;
      const stored = await api.invoke("provider:set-key", { providerId: id, key });
      await refresh();
      return stored;
    });
    if (ok) {
      setKey("");
      setOpen(false);
    }
  }

  async function removeKey() {
    if (!provider) return;
    await save.run(async () => {
      const result = await api.invoke("provider:clear-key", { providerId: provider.id });
      await refresh();
      return result;
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{provider ? strings.settings.editProvider : strings.settings.addProvider}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <FormField label={strings.settings.fields.kind}>
            <Select value={kind} onValueChange={(value) => changeKind(value as Kind)} disabled={Boolean(provider)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((item) => (
                  <SelectItem key={item} value={item}>
                    {strings.settings.kinds[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {kind === "openai-compatible" ? (
            <FormField label={strings.settings.fields.label} htmlFor="provider-label">
              <Input id="provider-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="LM Studio" />
            </FormField>
          ) : null}
          {kind === "ollama" || kind === "openai-compatible" ? (
            <FormField label={strings.settings.fields.baseUrl} htmlFor="provider-url">
              <Input id="provider-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder={kind === "ollama" ? OLLAMA_URL : "http://localhost:1234/v1"} />
            </FormField>
          ) : null}
          <FormField label={strings.settings.fields.model} htmlFor="provider-model" hint={strings.settings.modelHints[kind]}>
            <Input id="provider-model" value={model} onChange={(event) => setModel(event.target.value)} />
          </FormField>
          <FormField label={strings.settings.fields.contextTokens} htmlFor="provider-context">
            <Input id="provider-context" type="number" min={1024} value={context} onChange={(event) => setContext(event.target.value)} className="w-40" />
          </FormField>
          {kind !== "ollama" ? (
            <FormField label={strings.settings.fields.key} htmlFor="provider-key" hint={strings.settings.keyHint}>
              <div className="flex gap-2">
                <Input
                  id="provider-key"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                  placeholder={provider?.key.hasKey ? strings.settings.keyPlaceholderSaved : strings.settings.keyPlaceholderNew}
                />
                {provider?.key.hasKey ? (
                  <Button variant="outline" onClick={() => void removeKey()}>
                    {strings.settings.removeKey}
                  </Button>
                ) : null}
              </div>
            </FormField>
          ) : null}
          {save.error ? <ErrorAlert>{save.error}</ErrorAlert> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {strings.common.cancel}
          </Button>
          <Button onClick={() => void submit()} disabled={save.saving || model.trim() === "" || (needsKey(kind) && !provider?.key.hasKey && key.trim() === "")}>
            {save.saving ? <LoaderCircle className="animate-spin" /> : null}
            {strings.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CheckLine({ label, check, lang }: { label: string; check: CheckResult; lang?: string }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span className="mt-0.5">
        {check.status === "pass" ? <Check className="size-4 text-emerald-600" /> : check.status === "fail" ? <X className="size-4 text-destructive" /> : <Circle className="size-3.5 text-muted-foreground" />}
      </span>
      <span lang={lang}>{label}</span>
      {check.status === "fail" ? <span className="text-muted-foreground">— {check.message}</span> : null}
      {check.status === "skipped" ? <span className="text-muted-foreground">— {strings.settings.checkSkipped}</span> : null}
    </li>
  );
}

// SPEC-110 R7: each check and each language, as Test connection found them
function TestReport({ report }: { report: ConnectionReport }) {
  const speed = strings.settings.speed(report.averageLatencyMs, report.outputTokensPerSecond);
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
      <ul className="flex flex-col gap-1.5">
        <CheckLine label={strings.settings.checks.reachable} check={report.reachable} />
        <CheckLine label={strings.settings.checks.structuredOutput} check={report.structuredOutput} />
        {LANGUAGE_CODES.map((code) => (
          <CheckLine key={code} label={`${strings.settings.checks.languages} ${LANGUAGES[code].nativeName}`} check={report.languages[code]} lang={code} />
        ))}
      </ul>
      {speed ? <p className="text-xs text-muted-foreground">{speed}</p> : null}
    </div>
  );
}

function ProviderCard({ view, provider }: { view: SettingsView; provider: Provider }) {
  const update = useSettingsStore((store) => store.update);
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<ConnectionReport>();
  const [error, setError] = useState<string>();
  const active = view.settings.llm.activeId === provider.id;

  async function test() {
    setTesting(true);
    setError(undefined);
    setReport(undefined);
    const result = await api.invoke("provider:test", { providerId: provider.id });
    if (result.ok) setReport(result.report);
    else setError(result.message);
    setTesting(false);
  }

  async function remove() {
    const providers = view.settings.llm.providers.filter((item) => item.id !== provider.id);
    const activeId = active ? providers[0]?.id : view.settings.llm.activeId;
    const result = await update({ llm: { providers, ...(activeId ? { activeId } : {}) } });
    if (!result.ok) setError(result.message);
  }

  async function use() {
    const result = await update({ llm: { providers: view.settings.llm.providers, activeId: provider.id } });
    if (!result.ok) setError(result.message);
  }

  return (
    <Card size="sm" className={active ? "ring-2 ring-primary" : undefined}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <p className="font-medium">{providerName(provider)}</p>
              {active ? <Badge>{strings.settings.active}</Badge> : null}
            </div>
            <p className="text-sm text-muted-foreground">
              {provider.model} · {strings.settings.context(provider.contextTokens)}
              {"baseUrl" in provider ? ` · ${provider.baseUrl}` : ""}
            </p>
            <PrivacyLabel privacy={provider.privacy} />
            {provider.kind !== "ollama" ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <KeyRound className="size-3.5" />
                {provider.key.hasKey ? strings.settings.keySaved(provider.key.last4) : strings.settings.noKey}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {!active ? (
              <Button size="sm" variant="secondary" onClick={() => void use()}>
                {strings.settings.useThis}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => void test()} disabled={testing}>
              {testing ? <LoaderCircle className="animate-spin" /> : <Plug />}
              {testing ? strings.settings.testing : strings.settings.test}
            </Button>
            <ProviderDialog
              view={view}
              provider={provider}
              trigger={
                <Button size="sm" variant="outline">
                  <Pencil />
                  {strings.common.edit}
                </Button>
              }
            />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="sm" variant="ghost" aria-label={strings.common.delete}>
                  <Trash2 />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{strings.settings.deleteProviderTitle}</AlertDialogTitle>
                  <AlertDialogDescription>{strings.settings.deleteProviderBody}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{strings.common.cancel}</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => void remove()}>
                    {strings.common.delete}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {report ? <TestReport report={report} /> : null}
      </CardContent>
    </Card>
  );
}

// SPEC-155 R10.1
function AiSection({ view }: { view: SettingsView }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{strings.settings.aiIntro}</p>
      {view.llmProviders.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{strings.settings.noProviders}</p> : null}
      {view.llmProviders.map((provider) => (
        <ProviderCard key={provider.id} view={view} provider={provider} />
      ))}
      <ProviderDialog
        view={view}
        trigger={
          <Button className="self-start">
            <Plus />
            {strings.settings.addProvider}
          </Button>
        }
      />
    </div>
  );
}

export { AiSection, TestReport };
