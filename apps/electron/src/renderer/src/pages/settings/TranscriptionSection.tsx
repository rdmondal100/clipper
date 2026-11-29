import { useEffect, useState } from "react";
import { KeyRound, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { LANGUAGE_CODES, LANGUAGES, WHISPER_MODELS } from "@shared/languages";
import type { LanguageCode, WhisperModel } from "@shared/languages";
import type { TranscriptionChoice } from "@shared/schemas";
import type { SettingsView } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorAlert } from "../../components/ErrorAlert";
import { ModelDownload } from "../../components/ModelDownload";
import { api } from "../../lib/api";
import { strings } from "../../lib/strings";
import { useSettingsStore } from "../../store/settingsStore";
import { FormField, newProviderId, SaveBar, useSave } from "./shared";

type CloudProvider = SettingsView["transcriptionProviders"][number];
const GROQ = { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3" };

function encode(choice: TranscriptionChoice) {
  return choice.kind === "local" ? `local:${choice.model}` : `cloud:${choice.providerId}`;
}

function decode(value: string): TranscriptionChoice {
  const [kind, rest] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  return kind === "local" ? { kind: "local", model: rest as WhisperModel } : { kind: "cloud", providerId: rest };
}

// installed models, plus the recommended one and the current one even when they aren't installed yet
function localOptions(view: SettingsView, language: LanguageCode, current: TranscriptionChoice) {
  const wanted = new Set<WhisperModel>([...view.installedWhisperModels, LANGUAGES[language].recommendedWhisperModel]);
  if (current.kind === "local") wanted.add(current.model);
  return WHISPER_MODELS.filter((model) => wanted.has(model));
}

function CloudDialog({ view, provider, trigger }: { view: SettingsView; provider?: CloudProvider; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(provider?.label ?? GROQ.label);
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? GROQ.baseUrl);
  const [model, setModel] = useState(provider?.model ?? GROQ.model);
  const [key, setKey] = useState("");
  const save = useSave();
  const update = useSettingsStore((store) => store.update);
  const refresh = useSettingsStore((store) => store.refresh);

  async function submit() {
    const id = provider?.id ?? newProviderId("transcription");
    const entry = { id, kind: "openai-compatible-transcription" as const, label: label.trim(), baseUrl: baseUrl.trim(), model: model.trim() };
    const providers = provider
      ? view.settings.transcription.providers.map((item) => (item.id === id ? entry : item))
      : [...view.settings.transcription.providers, entry];
    const ok = await save.run(async () => {
      const saved = await update({ transcription: { providers, byLanguage: view.settings.transcription.byLanguage } });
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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{provider ? strings.settings.editCloud : strings.settings.addCloud}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <FormField label={strings.settings.fields.label} htmlFor="cloud-label">
            <Input id="cloud-label" value={label} onChange={(event) => setLabel(event.target.value)} />
          </FormField>
          <FormField label={strings.settings.fields.baseUrl} htmlFor="cloud-url">
            <Input id="cloud-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
          </FormField>
          <FormField label={strings.settings.fields.model} htmlFor="cloud-model">
            <Input id="cloud-model" value={model} onChange={(event) => setModel(event.target.value)} />
          </FormField>
          <FormField label={strings.settings.fields.key} htmlFor="cloud-key" hint={strings.settings.keyHint}>
            <Input
              id="cloud-key"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder={provider?.key.hasKey ? strings.settings.keyPlaceholderSaved : strings.settings.keyPlaceholderNew}
            />
          </FormField>
          {save.error ? <ErrorAlert>{save.error}</ErrorAlert> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {strings.common.cancel}
          </Button>
          <Button onClick={() => void submit()} disabled={save.saving || label.trim() === "" || model.trim() === "" || baseUrl.trim() === ""}>
            {save.saving ? <LoaderCircle className="animate-spin" /> : null}
            {strings.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// SPEC-155 R10.2: how each language is transcribed, plus the cloud providers to choose from
function TranscriptionSection({ view }: { view: SettingsView }) {
  const update = useSettingsStore((store) => store.update);
  const [draft, setDraft] = useState(view.transcriptionByLanguage);
  const save = useSave();

  useEffect(() => setDraft(view.transcriptionByLanguage), [view.transcriptionByLanguage]);

  async function remove(provider: CloudProvider) {
    // languages that used it fall back to their local default
    const byLanguage = Object.fromEntries(
      Object.entries(view.settings.transcription.byLanguage).filter(([, choice]) => !(choice.kind === "cloud" && choice.providerId === provider.id)),
    );
    await save.run(() => update({ transcription: { providers: view.settings.transcription.providers.filter((item) => item.id !== provider.id), byLanguage } }));
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">{strings.settings.transcriptionIntro}</p>

      <div className="flex flex-col gap-4">
        {LANGUAGE_CODES.map((code) => {
          const choice = draft[code];
          const missing = choice.kind === "local" && !view.installedWhisperModels.includes(choice.model);
          return (
            <div key={code} className="grid items-start gap-2 sm:grid-cols-[8rem_1fr]">
              <span lang={code} className="pt-1.5 text-lg">
                {LANGUAGES[code].nativeName}
              </span>
              <div className="flex flex-col gap-1.5">
                <Select value={encode(choice)} onValueChange={(value) => setDraft({ ...draft, [code]: decode(value) })}>
                  <SelectTrigger className="w-full max-w-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {localOptions(view, code, choice).map((model) => {
                        const notes = [
                          model === LANGUAGES[code].recommendedWhisperModel ? strings.settings.recommended : "",
                          view.installedWhisperModels.includes(model) ? "" : strings.settings.notInstalled,
                        ].filter(Boolean);
                        return (
                          <SelectItem key={model} value={`local:${model}`}>
                            {strings.settings.local(model)}
                            {notes.length > 0 ? ` (${notes.join(", ")})` : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectGroup>
                    {view.transcriptionProviders.length > 0 ? (
                      <SelectGroup>
                        <SelectLabel>{strings.settings.cloudProviders}</SelectLabel>
                        {view.transcriptionProviders.map((provider) => (
                          <SelectItem key={provider.id} value={`cloud:${provider.id}`}>
                            {strings.settings.cloud(provider.label, provider.model)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ) : null}
                  </SelectContent>
                </Select>
                {missing ? (
                  <>
                    <p className="text-xs text-amber-700 dark:text-amber-400">{strings.settings.missingModel(choice.model, view.modelsDir)}</p>
                    <ModelDownload model={choice.model} installed={false} />
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <SaveBar
        saving={save.saving}
        saved={save.saved}
        error={save.error}
        onSave={() => void save.run(() => update({ transcription: { providers: view.settings.transcription.providers, byLanguage: draft } }))}
      />

      <section className="flex flex-col gap-3 border-t pt-5">
        <h3 className="font-medium">{strings.settings.cloudProviders}</h3>
        {view.transcriptionProviders.length === 0 ? <p className="text-sm text-muted-foreground">{strings.settings.noCloudProviders}</p> : null}
        {view.transcriptionProviders.map((provider) => (
          <Card key={provider.id} size="sm">
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <p className="font-medium">{provider.label}</p>
                <p className="text-sm text-muted-foreground">
                  {provider.model} · {provider.baseUrl}
                </p>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <KeyRound className="size-3.5" />
                  {provider.key.hasKey ? strings.settings.keySaved(provider.key.last4) : strings.settings.noKey}
                </p>
              </div>
              <div className="flex gap-2">
                <CloudDialog
                  view={view}
                  provider={provider}
                  trigger={
                    <Button size="sm" variant="outline">
                      <Pencil />
                      {strings.common.edit}
                    </Button>
                  }
                />
                <Button size="sm" variant="ghost" aria-label={strings.common.delete} onClick={() => void remove(provider)}>
                  <Trash2 />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        <CloudDialog
          view={view}
          trigger={
            <Button variant="outline" className="self-start">
              <Plus />
              {strings.settings.addCloud}
            </Button>
          }
        />
      </section>
    </div>
  );
}

export { TranscriptionSection };
