import { z } from "zod";
import { FACECAM_CHOICES, FACECAM_PLACEMENTS } from "./facecam";
import { LANGUAGE_CODES, WHISPER_MODELS } from "./languages";

// Zod schemas for everything that comes from outside our code: project files on disk, LLM output,
// ffprobe output. Each spec that owns a file is named next to its schema; change both together.

const LanguageCodeSchema = z.enum(LANGUAGE_CODES);

const StageNameSchema = z.enum([
  "ingest",
  "transcribe",
  "segment",
  "highlights",
  "snap",
  "reframe",
  "captions",
  "render",
]);

const PresetIdSchema = z.enum(["youtube-shorts", "facebook-reels", "instagram-reels", "tiktok"]);

// SPEC-085: where the face reaction goes in a gaming short
const FacecamPlacementSchema = z.enum(FACECAM_PLACEMENTS);
const FacecamChoiceSchema = z.enum(FACECAM_CHOICES);
// the webcam box the user marked, normalized to the source frame
const FacecamBoxSchema = z
  .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) })
  .refine((box) => box.x + box.w <= 1 + 1e-6 && box.y + box.h <= 1 + 1e-6, { message: "The webcam box must be inside the frame" });
const FacecamSettingSchema = z.object({ placement: FacecamChoiceSchema, box: FacecamBoxSchema.optional() });

// SPEC-010: project.json
const ProjectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^\d{8}-\d{6}-[a-z0-9]{6}$/),
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
  language: LanguageCodeSchema,
  source: z.object({
    path: z.string().min(1), // absolute, exactly as given; "media/source.<ext>" (relative) when copied
    sizeBytes: z.number().int().nonnegative(),
    mtimeMs: z.number().nonnegative(),
    copied: z.boolean(), // true when the source was copied into media/
  }),
  settings: z.object({
    clipCount: z.number().int().min(1).max(30),
    minSec: z.number().positive(),
    maxSec: z.number().positive(),
    presets: z.array(PresetIdSchema).min(1),
    contentType: z.enum(["podcast", "lecture", "religious-talk", "tutorial", "vlog", "interview", "gaming", "other"]).optional(),
    captionStyle: z.string().optional(), // SPEC-090 R9: a caption-styles.json id; absent → the file's default
    facecam: FacecamSettingSchema.optional(), // SPEC-085: gaming projects only
    manualClips: z.array(z.object({ start: z.number().nonnegative(), end: z.number().positive(), title: z.string().optional() })).max(30).optional(), // SPEC-200
  }),
  rights: z.object({ confirmedAt: z.iso.datetime(), url: z.string() }).optional(), // SPEC-190
});

// SPEC-010 / SPEC-020: manifest.json
const StageRecordSchema = z.object({
  version: z.number().int().positive(),
  inputHash: z.string().min(1),
  outputs: z.array(z.string()),
  completedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
});

const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  stages: z.partialRecord(StageNameSchema, StageRecordSchema),
  // per-clip stages (reframe, captions, render) record per clip so one clip can re-render alone
  clips: z.record(z.string(), z.partialRecord(StageNameSchema, StageRecordSchema)),
});

// SPEC-030: the parts of `ffprobe -show_format -show_streams -of json` that ingest reads
const FfprobeStreamSchema = z.object({
  index: z.number().int().nonnegative(),
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  avg_frame_rate: z.string().optional(),
  r_frame_rate: z.string().optional(),
  sample_rate: z.string().optional(), // ffprobe prints it as a string
  channels: z.number().int().optional(),
  disposition: z.object({ default: z.number().optional(), attached_pic: z.number().optional() }).optional(),
  tags: z.record(z.string(), z.string()).optional(),
  side_data_list: z.array(z.object({ side_data_type: z.string().optional(), rotation: z.number().optional() })).optional(),
});

const FfprobeOutputSchema = z.object({
  streams: z.array(FfprobeStreamSchema),
  format: z.object({ format_name: z.string(), duration: z.string().optional() }),
});

// SPEC-030: media/probe.json
const ProbeSchema = z.object({
  schemaVersion: z.literal(1),
  durationSec: z.number().positive(),
  container: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  video: z.object({
    streamIndex: z.number().int().nonnegative(), // the stream ingest used; render maps the same one
    width: z.number().int().positive(), // displayed size, rotation applied
    height: z.number().int().positive(),
    fps: z.number().positive(), // average frame rate
    codec: z.string(),
    rotation: z.number().int().min(0).max(359), // display-matrix degrees counter-clockwise, as ffprobe reports
  }),
  audio: z.object({
    streamIndex: z.number().int().nonnegative(),
    codec: z.string(),
    sampleRate: z.number().int().positive(),
    channels: z.number().int().positive(),
  }),
});

// SPEC-030: media/loudness.json, RMS dBFS per 0.5 s window
const LoudnessSchema = z.object({
  schemaVersion: z.literal(1),
  windowSec: z.literal(0.5),
  dbfs: z.array(z.number()),
});

// SPEC-040: stages/transcript.json
const WordSchema = z.object({
  w: z.string().min(1),
  s: z.number().nonnegative(),
  e: z.number().nonnegative(),
  p: z.number().min(0).max(1).optional(),
});

const TranscriptSchema = z.object({
  schemaVersion: z.literal(1),
  language: LanguageCodeSchema,
  provider: z.string(),
  model: z.string(),
  durationSec: z.number().positive(),
  words: z.array(WordSchema),
  scriptCheck: z.union([
    z.object({ ok: z.literal(true) }),
    z.object({ ok: z.literal(false), reason: z.string() }),
  ]),
  warnings: z.array(z.string()),
});

// SPEC-040 R4: stages/transcribe-chunks/NN.json, raw words of one chunk on the full timeline
const TranscribeChunkSchema = z.object({
  schemaVersion: z.literal(1),
  inputHash: z.string().min(1),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  words: z.array(WordSchema),
  warnings: z.array(z.string()),
});

// SPEC-040: the parts of whisper-cli's `-ojf` JSON we read. Token text holds raw bytes (R6), so the
// file is parsed as latin1 and each text is turned back into bytes before decoding
const WhisperTokenSchema = z.object({
  text: z.string(),
  offsets: z.object({ from: z.number(), to: z.number() }), // milliseconds
  p: z.number().optional(),
});

const WhisperOutputSchema = z.object({
  transcription: z.array(
    z.object({
      offsets: z.object({ from: z.number(), to: z.number() }),
      tokens: z.array(WhisperTokenSchema).default([]),
    }),
  ),
});

// SPEC-040: an OpenAI-compatible `verbose_json` transcription with word timestamps (seconds)
const OpenAiTranscriptionSchema = z.object({
  text: z.string(),
  words: z.array(z.object({ word: z.string(), start: z.number(), end: z.number() })).optional(),
});

// SPEC-050: stages/segments.json
const SegmentSchema = z.object({
  id: z.number().int().nonnegative(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string().min(1),
  firstWord: z.number().int().nonnegative(),
  lastWord: z.number().int().nonnegative(),
});

const SegmentsSchema = z.object({
  schemaVersion: z.literal(1),
  segments: z.array(SegmentSchema),
});

// SPEC-060: what the LLM must return for one window (validated again in highlights/validate.ts)
const RubricSchema = z.object({
  hook: z.number().int().min(1).max(10),
  standalone: z.number().int().min(1).max(10),
  payoff: z.number().int().min(1).max(10),
  emotion: z.number().int().min(1).max(10),
  clarity: z.number().int().min(1).max(10),
});

const LlmCandidateSchema = z.object({
  startSegmentId: z.number().int().nonnegative(),
  endSegmentId: z.number().int().nonnegative(),
  title: z.string().min(1),
  hook: z.string().min(1),
  reason: z.string(),
  scores: RubricSchema,
});

const MapResponseSchema = z.object({
  candidates: z.array(LlmCandidateSchema).max(3),
});

const RankResponseSchema = z.object({
  picks: z.array(z.number().int().nonnegative()),
});

// SPEC-060: stages/candidates.json
const CandidateSchema = LlmCandidateSchema.extend({
  id: z.string().regex(/^c\d{2,}$/),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  total: z.number().min(0).max(100),
  windowIndex: z.number().int().nonnegative(),
});

const CandidatesSchema = z.object({
  schemaVersion: z.literal(1),
  promptVersion: z.string(),
  provider: z.string(),
  model: z.string(),
  candidates: z.array(CandidateSchema),
  warnings: z.array(z.string()),
  usage: z.object({
    calls: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  }),
});

// SPEC-070: stages/clips.json
const ClipSchema = z.object({
  id: z.string(),
  candidateId: z.string(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  firstSegment: z.number().int().nonnegative(),
  lastSegment: z.number().int().nonnegative(),
  title: z.string(),
  hook: z.string(),
  total: z.number(),
  flags: z.array(z.string()),
});

const ClipsSchema = z.object({
  schemaVersion: z.literal(1),
  clips: z.array(ClipSchema),
});

// SPEC-150: the v1 edits file; still read, migrated to v2 on read (SPEC-210 R1)
const ClipEditsV1Schema = z.object({
  schemaVersion: z.literal(1),
  start: z.number().nonnegative().optional(), // trimmed edges on the source timeline (R2)
  end: z.number().nonnegative().optional(),
  words: z.array(WordSchema).optional(), // edited caption words on clip time (R3)
  captionStyle: z.string().optional(),
  layout: z.enum(["auto", "fill", "split", "fit-blur", "facecam"]).optional(),
  facecamPlacement: FacecamChoiceSchema.optional(), // SPEC-085 R2: wins over the project's placement
  status: z.enum(["kept", "discarded"]).optional(), // R10
  updatedAt: z.iso.datetime(),
});

// SPEC-210 / ADR-0010: one source range on the clip's main track; edited time is their concatenation
const MainSegmentSchema = z
  .object({ id: z.string().min(1), srcStart: z.number().nonnegative(), srcEnd: z.number().nonnegative() })
  .refine((segment) => segment.srcEnd > segment.srcStart, { message: "a segment must end after it starts" });

// SPEC-210: a timed item on a layer track (edited time); later specs extend the item kinds
const LayerItemSchema = z.object({ id: z.string().min(1), start: z.number().nonnegative(), end: z.number().nonnegative(), z: z.number().int() });

// SPEC-210: edits/<clipId>.json v2, the user's changes to one clip; pipeline outputs are never edited
const ClipEditsSchema = z.object({
  schemaVersion: z.literal(2),
  main: z.array(MainSegmentSchema).min(1),
  words: z.array(WordSchema).optional(), // edited caption words on the SOURCE timeline, so cuts never lose timing (R4)
  captionStyle: z.string().optional(),
  layout: z.enum(["auto", "fill", "split", "fit-blur", "facecam"]).optional(),
  facecamPlacement: FacecamChoiceSchema.optional(),
  status: z.enum(["kept", "discarded"]).optional(),
  tracks: z
    .object({ text: z.array(LayerItemSchema), image: z.array(LayerItemSchema), broll: z.array(LayerItemSchema), audio: z.array(LayerItemSchema) })
    .optional(),
  updatedAt: z.iso.datetime(),
});

// what may be on disk: either version (R1)
const StoredClipEditsSchema = z.union([ClipEditsSchema, ClipEditsV1Schema]);

// SPEC-210 R5: edits/<clipId>.history.json; whole documents, small enough that diffs aren't worth it
const EditHistorySchema = z.object({
  schemaVersion: z.literal(1),
  cursor: z.number().int().nonnegative(),
  entries: z.array(z.object({ at: z.iso.datetime(), before: ClipEditsSchema.nullable(), after: ClipEditsSchema.nullable() })),
});

// SPEC-080: stages/faces/<clipId>.json, raw detections; reused while model and clip range match
const FaceBoxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), score: z.number() });

const FacesFileSchema = z.object({
  schemaVersion: z.literal(1),
  model: z.string(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  fps: z.number().positive(),
  samples: z.array(z.object({ t: z.number().nonnegative(), faces: z.array(FaceBoxSchema) })),
});

// SPEC-080: stages/reframe/<clipId>.json; x is the crop's left edge in source pixels
const ReframeSchema = z.object({
  schemaVersion: z.literal(1),
  layout: z.enum(["fill", "split", "fit-blur", "facecam", "gameplay"]),
  placement: FacecamPlacementSchema.optional(), // SPEC-085: facecam only; absent = "top" (SPEC-080)
  sourceWidth: z.number().int().positive(),
  sourceHeight: z.number().int().positive(),
  crops: z.array(
    z.object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      y: z.number().int().nonnegative(),
      keyframes: z.array(z.object({ t: z.number().nonnegative(), x: z.number().int().nonnegative(), cut: z.literal(true).optional() })).min(1),
    }),
  ),
});

// SPEC-100: exports/<clipId>.meta.json, the human text that the ASCII file names leave out (R6)
const ExportMetaSchema = z.object({
  schemaVersion: z.literal(1),
  clipId: z.string(),
  language: LanguageCodeSchema,
  title: z.string(),
  hook: z.string(),
  start: z.number().nonnegative(), // on the source timeline
  end: z.number().nonnegative(),
  files: z.array(z.object({ presetId: PresetIdSchema, video: z.string(), thumbnail: z.string() })),
});

// SPEC-100: resources/presets.json
const PresetSchema = z.object({
  id: PresetIdSchema,
  label: z.string(),
  width: z.literal(1080),
  height: z.literal(1920),
  maxFps: z.union([z.literal(30), z.literal(60)]),
  minDurationSec: z.number().positive(),
  maxDurationSec: z.number().positive(),
  loudnessLUFS: z.number(),
  captionSafe: z.object({
    top: z.number().int().nonnegative(),
    bottom: z.number().int().nonnegative(),
    side: z.number().int().nonnegative(),
  }),
});

const PresetsFileSchema = z.object({
  schemaVersion: z.literal(1),
  checkedAt: z.string(), // when someone last verified the limits against the platforms
  presets: z.array(PresetSchema),
});

// SPEC-090 R8: resources/caption-styles.json; colours are RRGGBB, the ASS writer turns them into &HAABBGGRR
const HexColourSchema = z.string().regex(/^[0-9A-Fa-f]{6}$/);

const CaptionStyleSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  fontSize: z.number().int().min(40).max(120),
  text: HexColourSchema,
  outline: HexColourSchema,
  outlineWidth: z.number().min(0).max(12),
  box: z.object({ colour: HexColourSchema, opacity: z.number().min(0).max(1), padding: z.number().min(0).max(40) }).nullable(),
  highlight: HexColourSchema.nullable(), // the active word's colour (R7); null: no word highlight
});

const CaptionStylesFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    default: z.string(),
    styles: z.array(CaptionStyleSchema).min(1),
  })
  .refine((file) => file.styles.some((style) => style.id === file.default), { message: "default must name one of the styles", path: ["default"] });

// SPEC-110: provider settings as stored. Keys are never part of them (they live in keys.bin), and
// parsing strips unknown fields, so a stray key-like field can't ride along to the renderer
const LlmProviderConfigSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string().min(1), kind: z.literal("ollama"), baseUrl: z.url(), model: z.string().min(1), contextTokens: z.number().int().positive() }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("openai-compatible"),
    label: z.string().min(1),
    baseUrl: z.url(),
    model: z.string().min(1),
    contextTokens: z.number().int().positive(),
  }),
  z.object({ id: z.string().min(1), kind: z.enum(["anthropic", "openai", "google"]), model: z.string().min(1), contextTokens: z.number().int().positive() }),
]);

const CloudTranscriptionConfigSchema = z.object({
  id: z.string().min(1),
  kind: z.literal("openai-compatible-transcription"),
  label: z.string().min(1),
  baseUrl: z.url(),
  model: z.string().min(1),
});

const TranscriptionProviderConfigSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string().min(1), kind: z.literal("whisper-local"), model: z.enum(WHISPER_MODELS) }),
  CloudTranscriptionConfigSchema,
]);

// SPEC-155: how one language is transcribed: a local whisper model or a saved cloud provider
const TranscriptionChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local"), model: z.enum(WHISPER_MODELS) }),
  z.object({ kind: z.literal("cloud"), providerId: z.string().min(1) }),
]);

// SPEC-155: the app settings, one row settings.key = "app". Keys are never part of them (SPEC-110 R5)
const OutputDefaultsSchema = z
  .object({
    presets: z.array(PresetIdSchema).min(1),
    clipCount: z.number().int().min(1).max(30),
    minSec: z.number().positive(),
    maxSec: z.number().positive(),
    captionStyle: z.string().optional(), // SPEC-090 R9
  })
  .refine((defaults) => defaults.minSec < defaults.maxSec, { message: "The shortest clip length must be less than the longest", path: ["minSec"] });

const OnboardingSchema = z.object({ completedAt: z.string().min(1), languages: z.array(LanguageCodeSchema).min(1) });

const AppSettingsSchema = z.object({
  schemaVersion: z.literal(1),
  projectsRoot: z.string().min(1).optional(),
  llm: z.object({ providers: z.array(LlmProviderConfigSchema), activeId: z.string().min(1).optional() }),
  transcription: z.object({
    providers: z.array(CloudTranscriptionConfigSchema),
    byLanguage: z.partialRecord(LanguageCodeSchema, TranscriptionChoiceSchema),
  }),
  defaults: OutputDefaultsSchema,
  lastLanguage: LanguageCodeSchema.optional(),
  onboarding: OnboardingSchema.optional(), // SPEC-155 R20: missing until setup is finished or skipped
});

// SPEC-155 R2: what settings:update accepts; a section replaces the stored one, null clears projectsRoot
const SettingsPatchSchema = z.object({
  projectsRoot: z.string().min(1).nullable().optional(),
  llm: AppSettingsSchema.shape.llm.optional(),
  transcription: AppSettingsSchema.shape.transcription.optional(),
  defaults: OutputDefaultsSchema.optional(),
  lastLanguage: LanguageCodeSchema.optional(),
  onboarding: OnboardingSchema.nullable().optional(), // null: run setup again
});

// SPEC-110 R5: what keys.bin holds once decrypted
const KeyFileSchema = z.object({
  schemaVersion: z.literal(1),
  keys: z.record(z.string(), z.string().min(1)), // provider id → key
});

// SPEC-160 R7: --replay-llm <dir>/provider.json, the provider the responses were recorded from
const LlmReplayProviderSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  model: z.string().min(1),
  contextTokens: z.number().int().positive(),
});

// SPEC-160 R7: --replay-llm <dir>/<request hash>.json, one recorded answer (value checked against the request schema on replay)
const LlmReplayEntrySchema = z.object({
  schemaVersion: z.literal(1),
  response: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), value: z.unknown(), usage: z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }) }),
    z.object({ ok: z.literal(false), kind: z.enum(["unreachable", "auth", "rate-limit", "context-overflow", "invalid-output", "other"]), message: z.string() }),
  ]),
});

// SPEC-180: fixtures/eval/matrix.json; each entry is a list of npm run clip options
const EvalMatrixEntrySchema = z.object({
  args: z.array(z.string()).min(1),
  prompt: z.boolean().default(true), // false: run without the registry's whisperPrompt
  label: z.string().min(1).optional(),
});

const EvalMatrixSchema = z.object({
  transcribers: z.array(EvalMatrixEntrySchema).default([]),
  clipTranscriber: EvalMatrixEntrySchema.optional(),
  clipArgs: z.array(z.string()).default([]),
  llms: z.array(EvalMatrixEntrySchema).default([]),
});

// SPEC-180: fixtures/eval/results/clips.json, what eval:clips ran; --score reads it back
const CheckStatusSchema = z.enum(["pass", "fail", "skipped"]);
const EvalClipRunsSchema = z.object({
  schemaVersion: z.literal(1),
  llms: z.array(z.object({ label: z.string(), slug: z.string(), languageCheck: z.record(LanguageCodeSchema, CheckStatusSchema) })),
  runs: z.array(z.object({ language: LanguageCodeSchema, fixture: z.string(), llm: z.string(), clips: z.number().int().nonnegative(), error: z.string().optional() })),
});

// SPEC-180: fixtures/eval/results/ratings-key.json, blind rating ID → the LLM that made the clip
const EvalRatingKeySchema = z.object({
  schemaVersion: z.literal(1),
  entries: z.array(z.object({ id: z.string(), language: LanguageCodeSchema, fixture: z.string(), llm: z.string(), clipId: z.string() })),
});

type Project = z.infer<typeof ProjectSchema>;
type StageName = z.infer<typeof StageNameSchema>;
type StageRecord = z.infer<typeof StageRecordSchema>;
type Manifest = z.infer<typeof ManifestSchema>;
type Probe = z.infer<typeof ProbeSchema>;
type FfprobeOutput = z.infer<typeof FfprobeOutputSchema>;
type Loudness = z.infer<typeof LoudnessSchema>;
type Word = z.infer<typeof WordSchema>;
type Transcript = z.infer<typeof TranscriptSchema>;
type TranscribeChunk = z.infer<typeof TranscribeChunkSchema>;
type WhisperOutput = z.infer<typeof WhisperOutputSchema>;
type Segment = z.infer<typeof SegmentSchema>;
type Segments = z.infer<typeof SegmentsSchema>;
type LlmCandidate = z.infer<typeof LlmCandidateSchema>;
type Candidate = z.infer<typeof CandidateSchema>;
type Candidates = z.infer<typeof CandidatesSchema>;
type Clip = z.infer<typeof ClipSchema>;
type ExportMeta = z.infer<typeof ExportMetaSchema>;
type CaptionStyle = z.infer<typeof CaptionStyleSchema>;
type ClipEdits = z.infer<typeof ClipEditsSchema>;
type ClipEditsV1 = z.infer<typeof ClipEditsV1Schema>;
type StoredClipEdits = z.infer<typeof StoredClipEditsSchema>;
type MainSegment = z.infer<typeof MainSegmentSchema>;
type EditHistory = z.infer<typeof EditHistorySchema>;
type CaptionStylesFile = z.infer<typeof CaptionStylesFileSchema>;
type FacesFile = z.infer<typeof FacesFileSchema>;
type Reframe = z.infer<typeof ReframeSchema>;
type Preset = z.infer<typeof PresetSchema>;
type PresetId = z.infer<typeof PresetIdSchema>;
type LlmProviderConfig = z.infer<typeof LlmProviderConfigSchema>;
type TranscriptionProviderConfig = z.infer<typeof TranscriptionProviderConfigSchema>;
type CloudTranscriptionConfig = z.infer<typeof CloudTranscriptionConfigSchema>;
type TranscriptionChoice = z.infer<typeof TranscriptionChoiceSchema>;
type OutputDefaults = z.infer<typeof OutputDefaultsSchema>;
type AppSettings = z.infer<typeof AppSettingsSchema>;
type SettingsPatch = z.infer<typeof SettingsPatchSchema>;
type KeyFile = z.infer<typeof KeyFileSchema>;
type EvalClipRuns = z.infer<typeof EvalClipRunsSchema>;
type EvalRatingKey = z.infer<typeof EvalRatingKeySchema>;

export {
  FacecamBoxSchema,
  FacecamChoiceSchema,
  FacecamPlacementSchema,
  FacecamSettingSchema,
  AppSettingsSchema,
  SettingsPatchSchema,
  CloudTranscriptionConfigSchema,
  OutputDefaultsSchema,
  TranscriptionChoiceSchema,
  CandidateSchema,
  CandidatesSchema,
  ClipSchema,
  ClipsSchema,
  EvalClipRunsSchema,
  EvalMatrixEntrySchema,
  EvalMatrixSchema,
  EvalRatingKeySchema,
  CaptionStyleSchema,
  ClipEditsSchema,
  ClipEditsV1Schema,
  EditHistorySchema,
  MainSegmentSchema,
  StoredClipEditsSchema,
  CaptionStylesFileSchema,
  ExportMetaSchema,
  FaceBoxSchema,
  FacesFileSchema,
  FfprobeOutputSchema,
  KeyFileSchema,
  LlmReplayEntrySchema,
  LlmReplayProviderSchema,
  LanguageCodeSchema,
  LlmCandidateSchema,
  LlmProviderConfigSchema,
  LoudnessSchema,
  ManifestSchema,
  MapResponseSchema,
  OpenAiTranscriptionSchema,
  PresetIdSchema,
  PresetSchema,
  PresetsFileSchema,
  ProbeSchema,
  ProjectSchema,
  RankResponseSchema,
  ReframeSchema,
  RubricSchema,
  SegmentSchema,
  SegmentsSchema,
  StageNameSchema,
  StageRecordSchema,
  TranscribeChunkSchema,
  TranscriptionProviderConfigSchema,
  TranscriptSchema,
  WhisperOutputSchema,
  WordSchema,
};
export type {
  AppSettings,
  SettingsPatch,
  CloudTranscriptionConfig,
  OutputDefaults,
  TranscriptionChoice,
  Candidate,
  Candidates,
  Clip,
  EvalClipRuns,
  EvalRatingKey,
  CaptionStyle,
  ClipEdits,
  ClipEditsV1,
  EditHistory,
  MainSegment,
  StoredClipEdits,
  CaptionStylesFile,
  ExportMeta,
  FacesFile,
  FfprobeOutput,
  KeyFile,
  LlmCandidate,
  LlmProviderConfig,
  Loudness,
  Manifest,
  Preset,
  PresetId,
  Probe,
  Project,
  Reframe,
  Segment,
  Segments,
  StageName,
  StageRecord,
  TranscribeChunk,
  Transcript,
  TranscriptionProviderConfig,
  WhisperOutput,
  Word,
};
