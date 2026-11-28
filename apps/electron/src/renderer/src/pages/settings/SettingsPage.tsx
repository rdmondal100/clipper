import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { strings } from "../../lib/strings";
import { useNavStore } from "../../store/navStore";
import { useSettingsStore } from "../../store/settingsStore";
import { AiSection } from "./AiSection";
import { OutputSection } from "./OutputSection";
import { AboutSection, PerformanceSection } from "./SystemSections";
import { TranscriptionSection } from "./TranscriptionSection";

const TABS = ["ai", "transcription", "output", "performance", "about"] as const;
type Tab = (typeof TABS)[number];

// SPEC-155 R10
function SettingsPage({ tab }: { tab?: string }) {
  const view = useSettingsStore((store) => store.view);
  const go = useNavStore((store) => store.go);
  const current: Tab = TABS.includes(tab as Tab) ? (tab as Tab) : "ai";

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-6 pb-16">
      <h1 className="text-2xl font-semibold tracking-tight">{strings.settings.title}</h1>
      {!view ? (
        <Skeleton className="h-64" />
      ) : (
        <Tabs value={current} onValueChange={(value) => go({ page: "settings", tab: value })}>
          <TabsList>
            {TABS.map((item) => (
              <TabsTrigger key={item} value={item}>
                {strings.settings.tabs[item]}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="ai" className="pt-4">
            <AiSection view={view} />
          </TabsContent>
          <TabsContent value="transcription" className="pt-4">
            <TranscriptionSection view={view} />
          </TabsContent>
          <TabsContent value="output" className="pt-4">
            <OutputSection view={view} />
          </TabsContent>
          <TabsContent value="performance" className="pt-4">
            <PerformanceSection />
          </TabsContent>
          <TabsContent value="about" className="pt-4">
            <AboutSection />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

export { SettingsPage };
