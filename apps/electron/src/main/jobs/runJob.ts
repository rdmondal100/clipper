import { createScrubbingLogger, createStructuredAI, createTranscriber, scrubSecrets } from "../ai";
import { createPipeline } from "../pipeline";
import type { Logger } from "../pipeline/log";
import type { FromWorker, StartMessage } from "./protocol";

type RunJobDeps = {
  post: (message: FromWorker) => void;
  signal: AbortSignal;
  createPipeline?: typeof createPipeline; // tests run fake stages
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// SPEC-120 R14: the worker's whole job — the CLI's pipeline wiring (SPEC-160 R1), reporting to main
async function runJob(message: StartMessage, deps: RunJobDeps): Promise<void> {
  const { post, signal } = deps;
  const secrets = () => [message.llm?.key, message.transcription.key];
  const scrub = (text: string) => scrubSecrets(text, secrets());

  // the runner writes the job log itself; main only needs the warnings, for the UI
  const forward: Logger = {
    debug: () => {},
    info: () => {},
    warn: (text) => post({ type: "warning", message: text }),
    error: () => {}, // a failure arrives as the result; repeating it as a warning would show it twice
  };
  const log = createScrubbingLogger(forward, secrets);

  try {
    const transcriber = createTranscriber(message.transcription.config, {
      whisperCli: message.bins.whisperCli,
      modelsDir: message.modelsDir,
      key: message.transcription.key,
    });
    const ai = message.llm ? createStructuredAI(message.llm.config, { key: message.llm.key, log }) : undefined;
    const pipeline = (deps.createPipeline ?? createPipeline)({
      bins: message.bins,
      fontsDir: message.fontsDir,
      modelsDir: message.modelsDir,
      ...(message.faceModel ? { faceModel: message.faceModel } : {}),
      presets: message.presets,
      ...(message.captionStyles ? { captionStyles: message.captionStyles } : {}),
      ai,
      transcriber,
      log,
    });
    const result = await pipeline.run(message.projectDir, {
      jobId: message.jobId,
      ...(message.clipIds ? { clipIds: message.clipIds } : {}),
      signal,
      onProgress: (update) => {
        const { stage, clipId, stageProgress, overall, note } = update;
        post({ type: "progress", update: { stage, ...(clipId ? { clipId } : {}), stageProgress, overall, ...(note ? { note: scrub(note) } : {}) } });
      },
    });
    if (result.ok) post({ type: "result", result: { ok: true, jobId: result.jobId } });
    else if (result.cancelled) post({ type: "result", result: { ok: false, cancelled: true, jobId: result.jobId } });
    else post({ type: "result", result: { ...result, message: scrub(result.message) } });
  } catch (error) {
    // R15: anything unexpected still ends with exactly one result
    post({ type: "result", result: { ok: false, workerError: true, message: scrub(errorText(error)) } });
  }
}

export { runJob };
export type { RunJobDeps };
