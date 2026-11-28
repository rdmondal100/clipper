import type { ClipperApi } from "@shared/types";

// the preload's bridge (SPEC-130 R4); pages call main only through this
const api: ClipperApi = window.clipper;

export { api };
