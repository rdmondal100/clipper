import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "./components/AppShell";
import { useSync } from "./hooks/useSync";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectPage } from "./pages/ProjectPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { ReviewPage } from "./pages/ReviewPage";
import { useNavStore } from "./store/navStore";

// SPEC-140: the top bar and the current page; main's state is mirrored by useSync
function App() {
  useSync();
  const route = useNavStore((store) => store.route);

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
