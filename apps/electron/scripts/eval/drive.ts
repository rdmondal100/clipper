// SPEC-180: run `npm run clip` in-process, so the eval measures exactly what the CLI and app run.
import { readdir } from "node:fs/promises";
import type { Transcriber } from "../../src/main/ai";
import { createPipeline } from "../../src/main/pipeline";
import type { Pipeline, PipelineDeps } from "../../src/main/pipeline";
import type { Logger } from "../../src/main/pipeline/log";
import { parseClipArgs } from "../cli/args";
import type { CliResult } from "../cli/output";
import { runClip } from "../cli/run";
import type { CliDeps } from "../cli/run";

type DriveDeps = Pick<CliDeps, "appDir" | "env" | "signal"> & {
  log: Logger;
  createPipeline?: (deps: PipelineDeps) => Pipeline; // tests pass fake stages
};

type DriveResult = { result: CliResult; projectId?: string; projectDir?: string };

// SPEC-180 "whisperPrompt on vs off": same transcriber, no prompt, and its own id so the cache tells them apart
function withoutPrompt(transcriber: Transcriber): Transcriber {
  return {
    ...transcriber,
    id: `${transcriber.id}+no-prompt`,
    transcribeChunk: ({ prompt: _prompt, ...input }) => transcriber.transcribeChunk(input),
  };
}

async function drive(argv: string[], deps: DriveDeps, options: { prompt?: boolean } = {}): Promise<DriveResult> {
  const parsed = parseClipArgs(argv);
  if (parsed.kind !== "run") throw new Error(`Bad clip options ${JSON.stringify(argv)}: ${parsed.kind === "error" ? parsed.message : "help"}`);
  const build = deps.createPipeline ?? createPipeline;
  let project: { id: string; dir: string } | undefined;
  let result: CliResult = { exitCode: 2, message: "The run ended without a result." };
  await runClip(parsed.args, {
    appDir: deps.appDir,
    cwd: deps.appDir,
    env: deps.env,
    signal: deps.signal,
    // progress would flood the eval's output; warnings and errors still show
    reporter: {
      log: { ...deps.log, debug: () => {}, info: () => {} },
      project: (info) => {
        project = { id: info.id, dir: info.dir };
      },
      progress: () => {},
      result: (value) => {
        result = value;
      },
    },
    createPipeline: options.prompt === false ? (pipelineDeps) => build({ ...pipelineDeps, transcriber: withoutPrompt(pipelineDeps.transcriber) }) : build,
  });
  return { result, ...(project ? { projectId: project.id, projectDir: project.dir } : {}) };
}

// one project per fixture folder: reuse it so ingest (and the clip transcript) is cached across eval runs
async function existingProject(projectsDir: string) {
  const entries = await readdir(projectsDir, { withFileTypes: true }).catch(() => []);
  return entries.find((entry) => entry.isDirectory())?.name;
}

function failure(result: CliResult) {
  if (result.exitCode === 0) return undefined;
  if (result.exitCode === 130) return "cancelled";
  return result.exitCode === 1 ? `${result.stage}: ${result.message}` : result.message;
}

export { drive, existingProject, failure, withoutPrompt };
export type { DriveDeps, DriveResult };
