// SPEC-180 measurements 1 and 2: every fixture through every matrix transcriber, scored and timed.
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LANGUAGES } from "@shared/languages";
import { TranscriptSchema } from "@shared/schemas";
import { projectPaths, readJsonFile } from "../../src/main/pipeline/project";
import { drive, existingProject, failure } from "./drive";
import type { DriveDeps } from "./drive";
import type { Fixture, MatrixEntry } from "./matrix";
import type { TranscriptResult } from "./report";
import { errorRate, parseReference, wordsInRange } from "./score";

type TranscriptEvalDeps = DriveDeps & { runsDir: string; now?: () => number };

// ingest once per fixture; its project folder is reused on the next eval run
async function ingest(fixture: Fixture, projectsDir: string, deps: TranscriptEvalDeps) {
  const id = await existingProject(projectsDir);
  const target = id ? ["--project", id] : [fixture.video, "--lang", fixture.language];
  const { result, projectId, projectDir } = await drive([...target, "--projects-dir", projectsDir, "--to", "ingest"], deps);
  const problem = failure(result);
  if (problem || !projectId || !projectDir) throw new Error(problem ?? "No project was created.");
  return { projectId, projectDir };
}

async function evalOne(fixture: Fixture, entry: MatrixEntry, project: { projectId: string; projectDir: string }, projectsDir: string, deps: TranscriptEvalDeps) {
  const now = deps.now ?? (() => performance.now());
  const base = { language: fixture.language, fixture: fixture.name, transcriber: entry.label, metric: LANGUAGES[fixture.language].evalMetric };
  const argv = ["--project", project.projectId, "--projects-dir", projectsDir, "--to", "transcribe", "--force", "transcribe", ...entry.args];
  // --force: a cached transcript would make the time meaningless
  const started = now();
  const { result } = await drive(argv, deps, { prompt: entry.prompt });
  const transcribeSec = (now() - started) / 1000;
  const problem = failure(result);
  if (problem) return { ...base, error: problem };

  const paths = projectPaths(project.projectDir);
  const transcript = await readJsonFile(paths.transcript, TranscriptSchema, deps.log);
  if (!transcript) return { ...base, error: "transcript.json is missing or damaged" };
  const keep = join(deps.runsDir, "transcripts", fixture.language, fixture.name, `${entry.slug}.transcript.json`);
  await copyFile(paths.transcript, keep);

  const timing = { durationSec: transcript.durationSec, transcribeSec };
  if (!fixture.reference) return { ...base, ...timing };
  const reference = parseReference(await readFile(fixture.reference, "utf8"));
  const score = errorRate(reference.text, wordsInRange(transcript.words, reference), fixture.language);
  return { ...base, ...timing, errors: score.errors, total: score.total };
}

async function runTranscriptEval(fixtures: readonly Fixture[], transcribers: readonly MatrixEntry[], deps: TranscriptEvalDeps) {
  const results: TranscriptResult[] = [];
  for (const fixture of fixtures) {
    const projectsDir = join(deps.runsDir, "transcripts", fixture.language, fixture.name, "project");
    await mkdir(projectsDir, { recursive: true });
    let project: { projectId: string; projectDir: string };
    try {
      project = await ingest(fixture, projectsDir, deps);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error); // already names the stage
      for (const entry of transcribers) results.push({ language: fixture.language, fixture: fixture.name, transcriber: entry.label, metric: LANGUAGES[fixture.language].evalMetric, error: message });
      continue;
    }
    for (const entry of transcribers) {
      if (deps.signal.aborted) return results;
      deps.log.info(`${fixture.language}/${fixture.name}: ${entry.label}`);
      results.push(await evalOne(fixture, entry, project, projectsDir, deps));
    }
  }
  return results;
}

export { runTranscriptEval };
export type { TranscriptEvalDeps };
