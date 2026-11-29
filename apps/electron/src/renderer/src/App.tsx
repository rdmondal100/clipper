import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "./components/AppShell";
import { useSync } from "./hooks/useSync";
import { NewProjectPage } from "./pages/NewProjectPage";
import { OnboardingPage } from "./pages/onboarding/OnboardingPage";
import { ProjectPage } from "./pages/ProjectPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { ReviewPage } from "./pages/ReviewPage";
import { useNavStore } from "./store/navStore";
import { useSettingsStore } from "./store/settingsStore";

// SPEC-140: the top bar and the current page; main's state is mirrored by useSync
function App() {
  useSync();
  const route = useNavStore((store) => store.route);
  const view = useSettingsStore((store) => store.view);

  // SPEC-155 R20: first-run setup replaces the app until it is finished or skipped
  if (view && !view.settings.onboarding) {
    return (
      <TooltipProvider>
        <OnboardingPage view={view} />
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <AppShell>
        {route.page === "projects" ? <ProjectsPage /> : null}
        {/* a new key remounts the form when a dropped file starts a fresh project */}
        {route.page === "new" ? <NewProjectPage key={route.sourcePath ?? ""} initialPath={route.sourcePath} /> : null}
        {route.page === "project" ? <ProjectPage key={route.id} id={route.id} /> : null}
        {route.page === "settings" ? <SettingsPage tab={route.tab} /> : null}
        {route.page === "review" ? <ReviewPage key={route.projectId} projectId={route.projectId} initialClipId={route.clipId} /> : null}
      </AppShell>
    </TooltipProvider>
  );
}

export { App };
