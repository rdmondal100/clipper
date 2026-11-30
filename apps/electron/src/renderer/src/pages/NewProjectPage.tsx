import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, FileVideo, LoaderCircle, Sparkles, Upload } from "lucide-react";
import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { PresetId, Project } from "@shared/schemas";
import type { SettingsView } from "@shared/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { parseTimestamps } from "@shared/timestamps";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { FacecamChoice } from "@shared/facecam";
import { ErrorAlert } from "../components/ErrorAlert";
import { FacecamBoxPicker } from "../components/FacecamBoxPicker";
import { FacecamPlacementPicker } from "../components/FacecamPlacementPicker";
import type { Box } from "../lib/box";
import { PrivacyLabel } from "../components/PrivacyLabel";
import { UrlImport } from "../components/UrlImport";
import { useFileDrop } from "../hooks/useFileDrop";
import { api } from "../lib/api";
import { strings } from "../lib/strings";
import { useImportStore } from "../store/importStore";
import { useNavStore } from "../store/navStore";
import { useProjectsStore } from "../store/projectsStore";
import { useSettingsStore } from "../store/settingsStore";

type ContentType = NonNullable<Project["settings"]["contentType"]>;
const CONTENT_TYPES = Object.keys(strings.newProject.contentTypes) as ContentType[];
const NO_CONTENT_TYPE = "none";

function basename(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </Label>
      {hint ? <p className="-mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}

// what this project will use, so nobody is surprised where the transcript goes (SPEC-110 R8)
function SetupSummary({ view, language }: { view: SettingsView; language: LanguageCode | undefined }) {
  const go = useNavStore((store) => store.go);
  const llm = view.llmProviders.find((provider) => provider.id === view.settings.llm.activeId);
  const choice = language ? view.transcriptionByLanguage[language] : undefined;
  const cloud = choice?.kind === "cloud" ? view.transcriptionProviders.find((provider) => provider.id === choice.providerId) : undefined;
  const transcription = !choice ? "—" : choice.kind === "local" ? strings.settings.local(choice.model) : cloud ? strings.settings.cloud(cloud.label, cloud.model) : strings.newProject.setupNone;

  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">{strings.newProject.setup}</p>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => go({ page: "settings" })}>
            {strings.newProject.changeSetup}
          </Button>
        </div>
        <div className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
          <span className="text-muted-foreground">{strings.newProject.setupLlm}</span>
          <div className="flex flex-col gap-1">
            <span>{llm ? `${llm.kind === "openai-compatible" ? llm.label : strings.settings.kinds[llm.kind]} · ${llm.model}` : strings.newProject.setupNone}</span>
            {llm ? <PrivacyLabel privacy={llm.privacy} /> : null}
          </div>
          <span className="text-muted-foreground">{strings.newProject.setupTranscription}</span>
          <span>{transcription}</span>
        </div>
      </CardContent>
    </Card>
  );
}

// SPEC-140 screen 2
function NewProjectPage({ initialPath }: { initialPath?: string }) {
  const view = useSettingsStore((store) => store.view);
  const go = useNavStore((store) => store.go);
  const [sourcePath, setSourcePath] = useState(initialPath);
  // SPEC-190: back on this page mid-download (or after it), the link tab is where it shows
  const [mode, setMode] = useState<"file" | "link">(() => (!initialPath && useImportStore.getState().current?.status !== undefined && useImportStore.getState().current?.status !== "cancelled" ? "link" : "file"));
  const imported = useImportStore((store) => store.current);
  const importDone = imported?.status === "done" ? imported : undefined;
  // the video the rest of the form works with: the picked file, or the finished download
  const activePath = mode === "file" ? sourcePath : importDone?.path;
  const [language, setLanguage] = useState<LanguageCode | undefined>();
  const [presets, setPresets] = useState<PresetId[]>([]);
  const [clipCount, setClipCount] = useState("10");
  const [minSec, setMinSec] = useState("20");
  const [maxSec, setMaxSec] = useState("60");
  const [contentType, setContentType] = useState<string>(NO_CONTENT_TYPE);
  const [timestamps, setTimestamps] = useState(""); // SPEC-200
  const [captionStyle, setCaptionStyle] = useState<string>(""); // SPEC-090 R9
  const [placement, setPlacement] = useState<FacecamChoice>("top"); // SPEC-085 R1
  const [markWebcam, setMarkWebcam] = useState(false);
  const [webcamBox, setWebcamBox] = useState<Box>();
  const [problems, setProblems] = useState<string[] | undefined>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const { dragging, handlers } = useFileDrop(setSourcePath);

  // a box marked on another video means nothing for this one
  useEffect(() => setWebcamBox(undefined), [activePath]);

  // pre-fill from the Output defaults and the last language, once the settings have arrived
  useEffect(() => {
    if (!view || initialized) return;
    const { defaults, lastLanguage } = view.settings;
    setPresets(defaults.presets);
    setClipCount(String(defaults.clipCount));
    setMinSec(String(defaults.minSec));
    setMaxSec(String(defaults.maxSec));
    setCaptionStyle(defaults.captionStyle ?? view.defaultCaptionStyle);
    setLanguage(lastLanguage);
    setInitialized(true);
  }, [view, initialized]);

  const count = Number(clipCount);
  const min = Number(minSec);
  const max = Number(maxSec);
  const lengthOk = Number.isFinite(min) && Number.isFinite(max) && min > 0 && min < max;
  const countOk = Number.isInteger(count) && count >= 1 && count <= 30;
  const gaming = contentType === "gaming";
  const parsedTimes = parseTimestamps(timestamps);
  // SPEC-200 R5: enough of the user's own timestamps means no AI provider is needed
  const llmNeeded = !(parsedTimes.ok && countOk && parsedTimes.clips.length >= count);

  // SPEC-120 R12: what would stop the job, for the chosen language; checked again when the window
  // regains focus, since the fix (a model file, a key) often happens outside this page
  useEffect(() => {
    if (!language) {
      setProblems(undefined);
      return;
    }
    let current = true;
    const check = () => void api.invoke("job:preflight", { language, needsLlm: llmNeeded }).then((result) => current && setProblems(result.problems));
    check();
    window.addEventListener("focus", check);
    return () => {
      current = false;
      window.removeEventListener("focus", check);
    };
  }, [language, view, llmNeeded]);
  const timesError = parsedTimes.ok ? undefined : strings.newProject.badTimestamp(parsedTimes.line, parsedTimes.text);
  const needsBox = gaming && placement !== "none" && markWebcam && !webcamBox;
  // SPEC-140 R3: why the button is disabled, in one line
  const blocker = !activePath
    ? mode === "link"
      ? strings.urlImport.needDownload
      : strings.newProject.needVideo
    : !language
      ? strings.newProject.needLanguage
      : presets.length === 0
        ? strings.newProject.needPlatform
        : !lengthOk || !countOk
          ? strings.newProject.badLength
          : timesError
            ? timesError
          : needsBox
            ? strings.newProject.needWebcamBox
            : problems === undefined || problems.length > 0
              ? strings.newProject.fixProblems
              : undefined;

  async function browse() {
    const picked = await api.invoke("dialog:pick-video");
    if (picked) setSourcePath(picked.path);
  }

  async function submit() {
    if (blocker || !activePath || !language) return;
    setBusy(true);
    setError(undefined);
    const settings: Project["settings"] = {
      clipCount: count,
      minSec: min,
      maxSec: max,
      presets,
      ...(contentType !== NO_CONTENT_TYPE ? { contentType: contentType as ContentType } : {}),
      ...(parsedTimes.ok && parsedTimes.clips.length > 0 ? { manualClips: parsedTimes.clips.slice(0, 30) } : {}),
      ...(captionStyle ? { captionStyle } : {}),
      // SPEC-085: only gaming projects carry a face reaction choice
      ...(gaming ? { facecam: { placement, ...(markWebcam && webcamBox && placement !== "none" ? { box: webcamBox } : {}) } } : {}),
    };
    const source = mode === "link" && importDone ? { importId: importDone.id } : { sourcePath: activePath };
    const created = await api.invoke("project:create", { ...source, language, settings });
    if (!created.ok) {
      setError(created.message);
      setBusy(false);
      return;
    }
    const started = await api.invoke("job:start", { projectId: created.project.id });
    void useProjectsStore.getState().refresh();
    void useSettingsStore.getState().refresh(); // lastLanguage changed
    if (!started.ok) setError(started.message);
    go({ page: "project", id: created.project.id });
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-7 p-6 pb-16">
      <h1 className="text-2xl font-semibold tracking-tight">{strings.newProject.title}</h1>

      <Field label={strings.newProject.video} hint={strings.newProject.videoHint}>
        <Tabs value={mode} onValueChange={(value) => setMode(value as "file" | "link")}>
          <TabsList>
            <TabsTrigger value="file">{strings.newProject.fromFile}</TabsTrigger>
            <TabsTrigger value="link">{strings.newProject.fromLink}</TabsTrigger>
          </TabsList>
          <TabsContent value="file">
            <div
              {...handlers}
              className={`flex items-center gap-4 rounded-xl border-2 border-dashed p-5 transition-colors ${dragging ? "border-primary bg-primary/5" : "border-border"}`}
            >
              {sourcePath ? (
                <>
                  <FileVideo className="size-8 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium" title={sourcePath}>
                      {basename(sourcePath)}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{sourcePath}</p>
                  </div>
                  <Button variant="outline" onClick={() => void browse()}>
                    {strings.newProject.change}
                  </Button>
                </>
              ) : (
                <>
                  <Upload className="size-8 shrink-0 text-muted-foreground" />
                  <p className="flex-1 text-sm text-muted-foreground">{strings.newProject.dropHere}</p>
                  <Button variant="outline" onClick={() => void browse()}>
                    {strings.common.browse}
                  </Button>
                </>
              )}
            </div>
          </TabsContent>
          <TabsContent value="link">
            <UrlImport />
          </TabsContent>
        </Tabs>
      </Field>

      <Field label={strings.newProject.language} hint={strings.newProject.languageHint}>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={3}
          value={language ?? ""}
          onValueChange={(value) => setLanguage(value === "" ? undefined : (value as LanguageCode))}
          className="grid w-full grid-cols-3"
          aria-label={strings.newProject.language}
        >
          {LANGUAGE_CODES.map((code) => (
            <ToggleGroupItem key={code} value={code} lang={code} className="h-16 text-xl data-[state=on]:border-primary data-[state=on]:bg-primary/10">
              {LANGUAGES[code].nativeName}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>

      <div className="grid gap-7 sm:grid-cols-2">
        <Field label={strings.newProject.platforms}>
          <div className="flex flex-col gap-2.5">
            {(view?.presets ?? []).map((preset) => (
              <label key={preset.id} className="flex items-center gap-2.5 text-sm">
                <Checkbox
                  checked={presets.includes(preset.id)}
                  onCheckedChange={(checked) => setPresets((current) => (checked ? [...current, preset.id] : current.filter((id) => id !== preset.id)))}
                />
                {preset.label}
              </label>
            ))}
          </div>
        </Field>

        <div className="flex flex-col gap-7">
          <Field label={strings.newProject.clipCount} htmlFor="clip-count">
            <Input id="clip-count" type="number" min={1} max={30} value={clipCount} onChange={(event) => setClipCount(event.target.value)} className="w-28" />
          </Field>
          <Field label={strings.newProject.length}>
            <div className="flex items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="min-sec" className="text-xs text-muted-foreground">
                  {strings.newProject.minLabel}
                </Label>
                <Input id="min-sec" type="number" min={1} value={minSec} onChange={(event) => setMinSec(event.target.value)} className="w-24" />
              </div>
              <span className="pb-2 text-muted-foreground">–</span>
              <div className="flex flex-col gap-1">
                <Label htmlFor="max-sec" className="text-xs text-muted-foreground">
                  {strings.newProject.maxLabel}
                </Label>
                <Input id="max-sec" type="number" min={2} value={maxSec} onChange={(event) => setMaxSec(event.target.value)} className="w-24" />
              </div>
            </div>
          </Field>
          {view && view.captionStyles.length > 0 ? (
            <Field label={strings.newProject.captionStyle} htmlFor="caption-style">
              <Select value={captionStyle} onValueChange={setCaptionStyle}>
                <SelectTrigger id="caption-style" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {view.captionStyles.map((style) => (
                    <SelectItem key={style.id} value={style.id}>
                      {style.label}
                      {style.highlight ? ` · ${strings.newProject.wordHighlight}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <Field label={`${strings.newProject.contentType} (${strings.common.optional})`}>
            <Select value={contentType} onValueChange={setContentType}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CONTENT_TYPE}>{strings.newProject.contentTypeNone}</SelectItem>
                {CONTENT_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {strings.newProject.contentTypes[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </div>

      <Field label={`${strings.newProject.timestamps} (${strings.common.optional})`} hint={strings.newProject.timestampsHint}>
        <Textarea
          value={timestamps}
          onChange={(event) => setTimestamps(event.target.value)}
          placeholder={strings.newProject.timestampsPlaceholder}
          rows={4}
          className="font-mono text-sm"
          aria-invalid={timesError ? true : undefined}
        />
        {timesError ? <p className="text-xs text-destructive">{timesError}</p> : null}
      </Field>

      {gaming ? (
        <Card>
          <CardHeader>
            <CardTitle>{strings.facecam.title}</CardTitle>
            <CardDescription>{strings.facecam.hint}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <FacecamPlacementPicker value={placement} onChange={(next) => next !== "project" && setPlacement(next)} />
            {placement !== "none" ? (
              <Field label={strings.facecam.find}>
                <RadioGroup value={markWebcam ? "manual" : "auto"} onValueChange={(value) => setMarkWebcam(value === "manual")} className="flex gap-5">
                  <label className="flex items-center gap-2 text-sm">
                    <RadioGroupItem value="auto" />
                    {strings.facecam.auto}
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <RadioGroupItem value="manual" />
                    {strings.facecam.manual}
                  </label>
                </RadioGroup>
                {markWebcam && activePath ? <FacecamBoxPicker sourcePath={activePath} box={webcamBox} onChange={setWebcamBox} /> : null}
              </Field>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {view ? <SetupSummary view={view} language={language} /> : null}

      {problems && problems.length > 0 ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{strings.newProject.problemsTitle}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {error ? <ErrorAlert>{error}</ErrorAlert> : null}

      <div className="flex flex-col items-start gap-2">
        <Button size="lg" disabled={Boolean(blocker) || busy} onClick={() => void submit()}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
          {busy ? strings.newProject.starting : strings.newProject.start}
        </Button>
        {blocker ? <p className="text-xs text-muted-foreground">{blocker}</p> : null}
      </div>
    </div>
  );
}

export { NewProjectPage };
