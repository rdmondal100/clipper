// SPEC-010 (Electron side) and SPEC-120 R3/R4: projects as folders on disk plus rows in the index.
// Folder/manifest logic itself lives in pipeline/project; trashing comes in as shell.trashItem.

export { getProjectRow, listProjectRows } from "./repo";
export type { ProjectRow } from "./repo";
export { createProjectService, MESSAGES as PROJECT_MESSAGES } from "./service";
export type { CreateInput, ProjectService } from "./service";
