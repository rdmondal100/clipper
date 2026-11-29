import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Cpu, LoaderCircle, RefreshCw, Scissors, TriangleAlert } from "lucide-react";
import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { providerLabel } from "@shared/providers";
import type { ConnectionReport, HardwareProfile, SettingsView } from "@shared/types";
import { OLLAMA_DEFAULT_URL, RECOMMENDED_OLLAMA_MODEL } from "@shared/whisperModels";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorAlert } from "../../components/ErrorAlert";
import { ModelDownload } from "../../components/ModelDownload";
import { api } from "../../lib/api";
import { strings } from "../../lib/strings";
import { useNavStore } from "../../store/navStore";
import { useSettingsStore } from "../../store/settingsStore";
import { TestReport } from "../settings/AiSection";
import { newProviderId } from "../settings/shared";
import { preferredOllamaModel, recommendedModels, slowOnThisPc } from "./plan";

const STEPS = ["pc", "languages", "transcription", "ai", "done"] as const;
const OLLAMA_CONTEXT = 8192;
const text = strings.onboarding;

function names(codes: LanguageCode[]) {
  return codes.map((code) => LANGUAGES[code].nativeName).join(", ");
}

function PcStep({ profile }: { profile?: HardwareProfile }) {
  if (!profile) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {strings.settings.detecting}
      </p>
    );
  }
  const advice = strings.settings.profiles[profile.profile];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Cpu className="size-5 text-muted-foreground" />
        <Badge>{advice.name}</Badge>
      </div>
      <p className="text-sm">{advice.advice}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {profile.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    </div>
  );
}

// a functional update: two quick clicks must not overwrite each other
function LanguagesStep({ languages, onChange }: { languages: LanguageCode[]; onChange: (update: (current: LanguageCode[]) => LanguageCode[]) => void }) {
  return (
    <div className="flex flex-col gap-3">
      {LANGUAGE_CODES.map((code) => (
        <Label key={code} className="flex w-fit cursor-pointer items-center gap-3 text-base font-normal">
          <Checkbox
            checked={languages.includes(code)}
            onCheckedChange={(checked) =>
              onChange((current) => (checked ? LANGUAGE_CODES.filter((item) => item === code || current.includes(item)) : current.filter((item) => item !== code)))
            }
          />
          <span lang={code}>{LANGUAGES[code].nativeName}</span>
        </Label>
      ))}
      {languages.length === 0 ? <p className="text-sm text-destructive">{text.languages.atLeastOne}</p> : null}
    </div>
  );
}

function TranscriptionStep({ view, languages, profile }: { view: SettingsView; languages: LanguageCode[]; profile?: HardwareProfile }) {
  return (
    <div className="flex flex-col gap-3">
      {recommendedModels(languages).map(({ model, languages: users }) => (
        <div key={model} className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium">whisper {model}</p>
              <p className="text-sm text-muted-foreground">{text.transcription.usedFor(names(users))}</p>
            </div>
            <ModelDownload model={model} installed={view.installedWhisperModels.includes(model)} />
          </div>
          {slowOnThisPc(profile?.profile, model) ? (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              {strings.models.slowHere}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function AiStep({ view, profile, onUseCloud }: { view: SettingsView; profile?: HardwareProfile; onUseCloud: () => void }) {
  const update = useSettingsStore((store) => store.update);
  const [ollama, setOllama] = useState<{ running: boolean; models: string[] }>();
  const [model, setModel] = useState<string>();
  const [error, setError] = useState<string>();
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<ConnectionReport>();
  const active = view.llmProviders.find((provider) => provider.id === view.settings.llm.activeId);

  const detect = useCallback(async () => {
    setOllama(undefined);
    const status = await api.invoke("ollama:detect", { baseUrl: OLLAMA_DEFAULT_URL });
    setOllama(status);
    setModel(preferredOllamaModel(profile?.profile, status.models));
  }, [profile?.profile]);

  useEffect(() => {
    void detect();
  }, [detect]);

  async function use() {
    if (!model) return;
    setError(undefined);
    const id = newProviderId("ollama");
    const provider = { id, kind: "ollama" as const, baseUrl: OLLAMA_DEFAULT_URL, model, contextTokens: OLLAMA_CONTEXT };
    const result = await update({ llm: { providers: [...view.settings.llm.providers, provider], activeId: id } });
    if (!result.ok) setError(result.message);
  }

  async function test() {
    if (!active) return;
    setTesting(true);
    setError(undefined);
    setReport(undefined);
    const result = await api.invoke("provider:test", { providerId: active.id });
    if (result.ok) setReport(result.report);
    else setError(result.message);
    setTesting(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {active ? (
        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <CheckCircle2 className="size-4 text-emerald-600" />
            {text.ai.inUse(`${providerLabel(active)} · ${active.model}`)}
          </p>
          <Button variant="outline" className="self-start" onClick={() => void test()} disabled={testing}>
            {testing ? <LoaderCircle className="animate-spin" /> : null}
            {testing ? strings.settings.testing : strings.settings.test}
          </Button>
          {report ? <TestReport report={report} /> : null}
        </div>
      ) : ollama === undefined ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          {text.ai.checking}
        </p>
      ) : ollama.running && ollama.models.length > 0 ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{text.ai.found}</p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ollama-model">{text.ai.pickModel}</Label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="ollama-model" className="w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ollama.models.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={() => void use()} disabled={!model}>
              {text.ai.use}
            </Button>
          </div>
        </div>
      ) : (
        <Alert>
          <TriangleAlert />
          <AlertDescription className="flex flex-col gap-2">
            <p className="font-medium text-foreground">{ollama.running ? text.ai.noModels : text.ai.notRunning}</p>
            <p>{text.ai.install}</p>
            <code className="w-fit rounded bg-muted px-2 py-1 font-mono text-xs text-foreground">ollama pull {RECOMMENDED_OLLAMA_MODEL[profile?.profile ?? "lite"]}</code>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => void detect()}>
                <RefreshCw />
                {text.ai.checkAgain}
              </Button>
              <Button size="sm" variant="ghost" onClick={onUseCloud}>
                {text.ai.useCloud}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
    </div>
  );
}

function DoneStep({ view, languages }: { view: SettingsView; languages: LanguageCode[] }) {
  const models = recommendedModels(languages);
  const ready = models.filter((row) => view.installedWhisperModels.includes(row.model)).length;
  const active = view.llmProviders.find((provider) => provider.id === view.settings.llm.activeId);
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      <li>{text.done.languages(names(languages))}</li>
      <li>{text.done.transcription(ready, models.length)}</li>
      <li>{text.done.ai(active ? `${providerLabel(active)} · ${active.model}` : undefined)}</li>
    </ul>
  );
}

// SPEC-155 R20–R21: first-run setup, shown until it is finished or skipped
function OnboardingPage({ view }: { view: SettingsView }) {
  const update = useSettingsStore((store) => store.update);
  const go = useNavStore((store) => store.go);
  const [step, setStep] = useState(0);
  const [languages, setLanguages] = useState<LanguageCode[]>([view.settings.lastLanguage ?? "en"]);
  const [profile, setProfile] = useState<HardwareProfile>();
  const [error, setError] = useState<string>();
  const current = STEPS[step] ?? "pc";

  useEffect(() => {
    void api.invoke("hardware:get-profile").then(setProfile);
  }, []);

  async function finish(then: "projects" | "settings-ai") {
    setError(undefined);
    const result = await update({ onboarding: { completedAt: new Date().toISOString(), languages: languages.length > 0 ? languages : ["en"] } });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    go(then === "projects" ? { page: "projects" } : { page: "settings", tab: "ai" });
  }

  const heading = {
    pc: text.pc,
    languages: text.languages,
    transcription: text.transcription,
    ai: text.ai,
    done: text.done,
  }[current];

  return (
    <div className="flex min-h-svh items-start justify-center overflow-y-auto bg-muted/30 px-4 py-10">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Scissors className="size-4" />
              </span>
              {text.title}
            </div>
            <span className="text-xs text-muted-foreground">{text.step(step + 1, STEPS.length)}</span>
          </div>
          <Progress value={((step + 1) / STEPS.length) * 100} className="mb-3" />
          <CardTitle className="text-lg">{heading.title}</CardTitle>
          <CardDescription>{heading.body}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {current === "pc" ? <PcStep profile={profile} /> : null}
          {current === "languages" ? <LanguagesStep languages={languages} onChange={setLanguages} /> : null}
          {current === "transcription" ? <TranscriptionStep view={view} languages={languages} profile={profile} /> : null}
          {current === "ai" ? <AiStep view={view} profile={profile} onUseCloud={() => void finish("settings-ai")} /> : null}
          {current === "done" ? <DoneStep view={view} languages={languages} /> : null}
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        </CardContent>
        <CardFooter className="flex items-center justify-between gap-2">
          {current !== "done" ? (
            <Button variant="link" className="px-0 text-muted-foreground" onClick={() => void finish("projects")}>
              {text.skip}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {step > 0 ? (
              <Button variant="outline" onClick={() => setStep(step - 1)}>
                {text.back}
              </Button>
            ) : null}
            {current === "done" ? (
              <Button onClick={() => void finish("projects")}>{text.done.start}</Button>
            ) : (
              <Button onClick={() => setStep(step + 1)} disabled={current === "languages" && languages.length === 0}>
                {text.next}
              </Button>
            )}
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}

export { OnboardingPage };
