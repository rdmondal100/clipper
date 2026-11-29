import { create } from "zustand";

// SPEC-140: one page at a time, no router dependency
type Route = { page: "projects" } | { page: "new"; sourcePath?: string } | { page: "project"; id: string } | { page: "review"; projectId: string; clipId?: string } | { page: "settings"; tab?: string };

type NavStore = {
  route: Route;
  go: (route: Route) => void;
};

const useNavStore = create<NavStore>((set) => ({
  route: { page: "projects" },
  go: (route) => set({ route }),
}));

export { useNavStore };
export type { Route };
