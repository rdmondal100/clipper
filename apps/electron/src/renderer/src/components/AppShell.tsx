import { FolderOpen, Plus, Scissors, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { strings } from "../lib/strings";
import { useNavStore } from "../store/navStore";

// the top bar and one page below it (SPEC-140 Screens)
function AppShell({ children }: { children: ReactNode }) {
  const route = useNavStore((store) => store.route);
  const go = useNavStore((store) => store.go);
  const onProjects = route.page === "projects" || route.page === "project" || route.page === "review";

  return (
    <div className="flex h-svh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-5">
        <div className="mr-4 flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Scissors className="size-4" />
          </span>
          {strings.appName}
        </div>
        <nav className="flex items-center gap-1">
          <Button variant={onProjects ? "secondary" : "ghost"} onClick={() => go({ page: "projects" })}>
            <FolderOpen />
            {strings.nav.projects}
          </Button>
          <Button variant={route.page === "settings" ? "secondary" : "ghost"} onClick={() => go({ page: "settings" })}>
            <Settings />
            {strings.nav.settings}
          </Button>
        </nav>
        <div className="ml-auto">
          <Button onClick={() => go({ page: "new" })} disabled={route.page === "new"}>
            <Plus />
            {strings.nav.newProject}
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}

export { AppShell };
