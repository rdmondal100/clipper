import { FACECAM_CHOICES } from "@shared/facecam";
import { WHISPER_MODELS } from "@shared/languages";
import { LanguageCodeSchema, ProjectSchema, SettingsPatchSchema } from "@shared/schemas";
import type { InvokeChannel, RequestOf } from "@shared/types";
import { z } from "zod";

const IdSchema = z.string().min(1).max(200);
// project-relative file names from the renderer; resolveProjectFile checks they stay inside
const RelativeFileSchema = z.string().min(1).max(500);
const ClipIdsSchema = z.array(IdSchema).min(1).max(100);

// SPEC-150: what clip:update may change; the service checks the values against the project
const ClipPatchSchema = z.object({
  start: z.number().nonnegative().optional(),
  end: z.number().nonnegative().optional(),
  pageTexts: z.array(z.string().max(2000)).max(500).optional(),
  captionStyle: z.string().regex(/^[a-z0-9-]+$/).optional(),
  layout: z.enum(["auto", "fill", "split", "fit-blur", "facecam"]).optional(),
  facecamPlacement: z.enum([...FACECAM_CHOICES, "project"]).optional(), // SPEC-085 R10: "project" removes the override
  status: z.enum(["kept", "discarded"]).optional(),
});

// SPEC-130 R1: every request is parsed before a handler sees it; null means "takes no request"
const REQUEST_SCHEMAS: { [Key in InvokeChannel]: z.ZodType<RequestOf<Key>> | null } = {
  "app:get-info": null,
  "dialog:pick-video": null,
  "dialog:pick-folder": null,
  "media:frame": z.object({ sourcePath: z.string().min(1).max(1000), at: z.number().min(0).max(1) }),
  "project:list": null,
  "project:get": z.object({ id: IdSchema }),
  "project:create": z.intersection(
    z.union([z.object({ sourcePath: z.string().min(1) }), z.object({ importId: IdSchema })]),
    z.object({ language: LanguageCodeSchema, settings: ProjectSchema.shape.settings }),
  ),
  "project:delete": z.object({ id: IdSchema }),
  "project:move-all": z.object({ root: z.string().min(1).max(1000) }),
  "project:open-folder": z.object({ id: IdSchema, sub: z.literal("exports").optional() }),
  "clip:reveal": z.object({ projectId: IdSchema, file: RelativeFileSchema }),
  "clip:open": z.object({ projectId: IdSchema, file: RelativeFileSchema }),
  "clip:get": z.object({ projectId: IdSchema, clipId: IdSchema }),
  "clip:update": z.object({ projectId: IdSchema, clipId: IdSchema, patch: ClipPatchSchema }),
  "clip:reset": z.object({ projectId: IdSchema, clipId: IdSchema }),
  "clip:undo": z.object({ projectId: IdSchema, clipId: IdSchema }),
  "clip:redo": z.object({ projectId: IdSchema, clipId: IdSchema }),
  "clip:rerender": z.object({ projectId: IdSchema, clipIds: ClipIdsSchema }),
  "clip:export": z.object({ projectId: IdSchema, clipIds: ClipIdsSchema, folder: z.string().min(1).max(1000).optional() }),
  "job:list": null,
  "job:start": z.object({ projectId: IdSchema }),
  "job:cancel": z.object({ jobId: IdSchema }),
  "job:preflight": z.object({ language: LanguageCodeSchema, needsLlm: z.boolean().optional() }),
  "settings:get": null,
  "settings:update": SettingsPatchSchema,
  "provider:set-key": z.object({ providerId: IdSchema, key: z.string().max(10_000) }),
  "provider:clear-key": z.object({ providerId: IdSchema }),
  "provider:test": z.object({ providerId: IdSchema }),
  "hardware:get-profile": null,
  "model:download": z.object({ model: z.enum(WHISPER_MODELS) }),
  "model:cancel-download": z.object({ model: z.enum(WHISPER_MODELS) }),
  "model:downloads": null,
  "ollama:detect": z.object({ baseUrl: z.url().max(500).optional() }),
  // SPEC-190 R1, R6: the rights box must be ticked, and only web links
  "import:start": z.object({ url: z.url({ protocol: /^https?$/ }).max(2000), rightsConfirmed: z.literal(true) }),
  "import:cancel": z.object({ importId: IdSchema }),
  "import:current": null,
  "import:update-downloader": null,
};

type Parsed<Key extends InvokeChannel> = { ok: true; request: RequestOf<Key> } | { ok: false; message: string };

function parseRequest<Key extends InvokeChannel>(channel: Key, request: unknown): Parsed<Key> {
  const schema = REQUEST_SCHEMAS[channel] as z.ZodType<RequestOf<Key>> | null;
  if (!schema) return { ok: true, request: undefined as RequestOf<Key> };
  const parsed = schema.safeParse(request);
  if (parsed.success) return { ok: true, request: parsed.data };
  // never echo the input back: provider:set-key carries a key
  return { ok: false, message: `Invalid request for ${channel}: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "request"} ${issue.message}`).join("; ")}` };
}

export { parseRequest, REQUEST_SCHEMAS };
