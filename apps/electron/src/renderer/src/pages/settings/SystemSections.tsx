import { useEffect, useState } from "react";
import { Cpu, LoaderCircle, RotateCcw } from "lucide-react";
import type { AppInfo, HardwareProfile } from "@shared/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "../../lib/api";
import { strings } from "../../lib/strings";
import { useSettingsStore } from "../../store/settingsStore";

// SPEC-155 R10.4: what was detected and what it means (M3 only shows it)
function PerformanceSection() {
  const [profile, setProfile] = useState<HardwareProfile>();

  useEffect(() => {
    void api.invoke("hardware:get-profile").then(setProfile);
  }, []);

  if (!profile) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {strings.settings.detecting}
      </p>
    );
  }

  const text = strings.settings.profiles[profile.profile];
  return (
    <Card className="max-w-xl">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Cpu className="size-5 text-muted-foreground" />
          <p className="font-medium">{strings.settings.profileTitle}</p>
          <Badge>{text.name}</Badge>
        </div>
        <p className="text-sm">{text.advice}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {profile.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// SPEC-155 R10.5
function AboutSection() {
  const [info, setInfo] = useState<AppInfo>();
  const update = useSettingsStore((store) => store.update);

  useEffect(() => {
    void api.invoke("app:get-info").then(setInfo);
  }, []);

  if (!info) return null;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-medium">
        {strings.appName} {info.version}
        {info.isDev ? " (dev)" : ""}
      </p>
      <p className="text-muted-foreground">{strings.tagline}</p>
      <h3 className="mt-3 font-medium">{strings.settings.aboutVersions}</h3>
      <ul className="text-muted-foreground">
        <li>{strings.settings.version("Electron", info.versions.electron)}</li>
        <li>{strings.settings.version("Chromium", info.versions.chrome)}</li>
        <li>{strings.settings.version("Node", info.versions.node)}</li>
      </ul>
      {/* SPEC-155 R20: clearing onboarding shows the setup again */}
      <Button variant="outline" className="mt-3 self-start" onClick={() => void update({ onboarding: null })}>
        <RotateCcw />
        {strings.settings.runSetupAgain}
      </Button>
    </div>
  );
}

export { AboutSection, PerformanceSection };
