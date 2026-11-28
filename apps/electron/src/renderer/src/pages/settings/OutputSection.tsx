import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import type { PresetId } from "@shared/schemas";
import type { SettingsView } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "../../lib/api";
import { strings } from "../../lib/strings";
import { useSettingsStore } from "../../store/settingsStore";
import { FormField, SaveBar, useSave } from "./shared";

// SPEC-155 R10.3: defaults for new projects and where they are created
function OutputSection({ view }: { view: SettingsView }) {
  const update = useSettingsStore((store) => store.update);
  const { defaults } = view.settings;
  const [presets, setPresets] = useState<PresetId[]>(defaults.presets);
  const [clipCount, setClipCount] = useState(String(defaults.clipCount));
  const [minSec, setMinSec] = useState(String(defaults.minSec));
  const [maxSec, setMaxSec] = useState(String(defaults.maxSec));
  const [captionStyle, setCaptionStyle] = useState(defaults.captionStyle ?? view.defaultCaptionStyle); // SPEC-090 R9
  // undefined: keep, null: back to the default folder
  const [root, setRoot] = useState<string | null | undefined>();
  const save = useSave();

  useEffect(() => {
    setPresets(defaults.presets);
    setClipCount(String(defaults.clipCount));
    setMinSec(String(defaults.minSec));
    setMaxSec(String(defaults.maxSec));
    setCaptionStyle(defaults.captionStyle ?? view.defaultCaptionStyle);
    setRoot(undefined);
  }, [defaults, view.defaultCaptionStyle]);

  const shownRoot = root === undefined ? view.projectsRoot : root === null ? strings.settings.resetFolder : root;

  async function pickFolder() {
    const folder = await api.invoke("dialog:pick-folder");
    if (folder) setRoot(folder);
  }

  function submit() {
    void save.run(() =>
      update({
        defaults: { presets, clipCount: Number(clipCount), minSec: Number(minSec), maxSec: Number(maxSec), captionStyle },
        ...(root !== undefined ? { projectsRoot: root } : {}),
      }),
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <p className="text-sm text-muted-foreground">{strings.settings.outputIntro}</p>

      <FormField label={strings.newProject.platforms}>
        <div className="flex flex-col gap-2.5 pt-1">
          {view.presets.map((preset) => (
            <label key={preset.id} className="flex items-center gap-2.5 text-sm">
              <Checkbox
                checked={presets.includes(preset.id)}
                onCheckedChange={(checked) => setPresets((current) => (checked ? [...current, preset.id] : current.filter((id) => id !== preset.id)))}
              />
              {preset.label}
            </label>
          ))}
        </div>
      </FormField>

      <FormField label={strings.newProject.clipCount} htmlFor="default-clips">
        <Input id="default-clips" type="number" min={1} max={30} value={clipCount} onChange={(event) => setClipCount(event.target.value)} className="w-28" />
      </FormField>

      <div className="flex items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="default-min">{strings.newProject.minLabel}</Label>
          <Input id="default-min" type="number" min={1} value={minSec} onChange={(event) => setMinSec(event.target.value)} className="w-24" />
        </div>
        <span className="pb-2 text-muted-foreground">–</span>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="default-max">{strings.newProject.maxLabel}</Label>
          <Input id="default-max" type="number" min={2} value={maxSec} onChange={(event) => setMaxSec(event.target.value)} className="w-24" />
        </div>
      </div>

      {view.captionStyles.length > 0 ? (
        <FormField label={strings.newProject.captionStyle} htmlFor="default-caption-style">
          <Select value={captionStyle} onValueChange={setCaptionStyle}>
            <SelectTrigger id="default-caption-style" className="w-48">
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
        </FormField>
      ) : null}

      <FormField label={strings.settings.projectsFolder} hint={strings.settings.projectsFolderHint}>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 text-xs" title={shownRoot}>
            {shownRoot}
          </code>
          <Button variant="outline" size="sm" onClick={() => void pickFolder()}>
            <FolderOpen />
            {strings.settings.changeFolder}
          </Button>
          {view.settings.projectsRoot || root ? (
            <Button variant="ghost" size="sm" onClick={() => setRoot(null)}>
              {strings.settings.resetFolder}
            </Button>
          ) : null}
        </div>
      </FormField>

      <SaveBar saving={save.saving} saved={save.saved} error={save.error} onSave={submit} />
    </div>
  );
}

export { OutputSection };
