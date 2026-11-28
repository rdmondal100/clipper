import { CaptionStylesFileSchema, LlmProviderConfigSchema, PresetSchema, StageNameSchema, TranscriptionProviderConfigSchema } from "@shared/schemas";
import { z } from "zod";

// SPEC-120: messages between main and the job worker; both sides parse what they receive

const BinsSchema = z.object({ ffmpeg: z.string(), ffprobe: z.string(), whisperCli: z.string(), ytDlp: z.string() });

const StartMessageSchema = z.object({
  type: z.literal("start"),
  jobId: z.string().min(1),
  projectDir: z.string().min(1),
  bins: BinsSchema,
  fontsDir: z.string(),
  modelsDir: z.string(),
  faceModel: z.string().optional(), // SPEC-080
  clipIds: z.array(z.string().min(1)).min(1).optional(), // SPEC-150: re-render just these clips
  presets: z.array(PresetSchema),
  captionStyles: CaptionStylesFileSchema.optional(), // SPEC-090 R8
  llm: z.object({ config: LlmProviderConfigSchema, key: z.string().optional() }).optional(),
  transcription: z.object({ config: TranscriptionProviderConfigSchema, key: z.string().optional() }),
});

const ToWorkerSchema = z.discriminatedUnion("type", [StartMessageSchema, z.object({ type: z.literal("cancel") })]);

const ProgressUpdateSchema = z.object({
  stage: StageNameSchema,
  clipId: z.string().optional(),
  stageProgress: z.number(),
  overall: z.number(),
  note: z.string().optional(),
});

// the runner's RunResult (SPEC-020), as it crosses the process boundary
const RunResultSchema = z.union([
  z.object({ ok: z.literal(true), jobId: z.string() }), // ran/skipped stay in the worker; main needs only the outcome
  z.object({
    ok: z.literal(false),
    cancelled: z.literal(false).optional(),
    jobId: z.string(),
    stage: StageNameSchema,
    clipId: z.string().optional(),
    message: z.string(),
    sourceMissing: z.literal(true).optional(),
  }),
  z.object({ ok: z.literal(false), cancelled: z.literal(true), jobId: z.string() }),
  // the worker itself failed before or around the run (bad message, unexpected error)
  z.object({ ok: z.literal(false), workerError: z.literal(true), message: z.string() }),
]);

const FromWorkerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), update: ProgressUpdateSchema }),
  z.object({ type: z.literal("warning"), message: z.string() }),
  z.object({ type: z.literal("result"), result: RunResultSchema }),
]);

type StartMessage = z.infer<typeof StartMessageSchema>;
type ToWorker = z.infer<typeof ToWorkerSchema>;
type FromWorker = z.infer<typeof FromWorkerSchema>;
type WorkerResult = z.infer<typeof RunResultSchema>;

export { FromWorkerSchema, StartMessageSchema, ToWorkerSchema };
export type { FromWorker, StartMessage, ToWorker, WorkerResult };
