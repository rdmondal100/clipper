import { SegmentsSchema, TranscriptSchema } from "@shared/schemas";
import { readJsonFile, writeJsonAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { MAX_SEC, MIN_SEC, segmentWords } from "./segment";

const MESSAGES = {
  noTranscript: "The transcript is missing or damaged. Run transcribe again (--force transcribe).",
  noSpeech: "No speech was found in this video, so there is nothing to make clips from.",
};

async function runSegment(ctx: StageContext) {
  const { dir, project, log } = ctx;
  const transcript = await readJsonFile(dir.transcript, TranscriptSchema, log);
  if (!transcript) throw new Error(MESSAGES.noTranscript);
  if (transcript.words.length === 0) throw new Error(MESSAGES.noSpeech); // SPEC-040 wrote it with a warning; here the job stops

  const segments = segmentWords(transcript.words, project.language);
  const short = segments.filter((segment) => segment.end - segment.start < MIN_SEC).length;
  const long = segments.filter((segment) => segment.end - segment.start > MAX_SEC).length;
  // counts only: segment text is transcript text and stays out of the logs
  log.info(`Segments: ${segments.length} from ${transcript.words.length} words (${short} under ${MIN_SEC} s, ${long} over ${MAX_SEC} s)`);

  await writeJsonAtomic(dir.segments, SegmentsSchema.parse({ schemaVersion: 1, segments }));
  ctx.progress(1);
  return { outputs: [dir.segments] };
}

// SPEC-050: words into numbered sentence segments, which the LLM picks by ID (ADR-0003)
function createSegmentStage(): Stage {
  return {
    name: "segment",
    version: 1,
    perClip: false,
    readsSource: false,
    settingsKey: (project) => ({ language: project.language }), // sentence enders and abbreviations
    run: (ctx) => runSegment(ctx),
  };
}

export { createSegmentStage, MESSAGES };
