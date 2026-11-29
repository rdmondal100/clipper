// SPEC-180 measurements 3 and 4: clips from every LLM for every fixture, then blind rating sheets.
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { ExportMetaSchema } from "@shared/schemas";
import type { EvalClipRuns, EvalRatingKey } from "@shared/schemas";
import { readJsonFile } from "../../src/main/pipeline/project";
import { drive, existingProject, failure } from "./drive";
import type { DriveDeps } from "./drive";
import type { Fixture, Matrix, MatrixEntry } from "./matrix";
import { assignBlindIds, ratingSheetCsv } from "./ratings";
import type { RatedClip } from "./ratings";

type CheckStatus = EvalClipRuns["llms"][number]["languageCheck"][LanguageCode];
type ClipEvalDeps = DriveDeps & {
  runsDir: string;
  languageCheck: (llm: MatrixEntry) => Promise<Record<LanguageCode, CheckStatus>>; // SPEC-110 R7
};

const RATING_FILE = /^ratings.*\.csv$/iu;

// one project per fixture, transcribed once with clipTranscriber; every LLM then reuses the transcript
async function transcribe(fixture: Fixture, matrix: Matrix, projectsDir: string, deps: ClipEvalDeps) {
  const id = await existingProject(projectsDir);
  const target = id ? ["--project", id] : [fixture.video, "--lang", fixture.language, ...matrix.clipArgs];
  const transcriber = matrix.clipTranscriber;
  const { result, projectId, projectDir } = await drive([...target, "--projects-dir", projectsDir, ...(transcriber?.args ?? []), "--to", "transcribe"], deps, { prompt: transcriber?.prompt });
  const problem = failure(result);
  if (problem || !projectId || !projectDir) throw new Error(problem ?? "No project was created.");
  return { projectId, projectDir };
}

// the rest of the pipeline with one LLM; the exports are copied aside before the next LLM replaces them
async function clipsFor(fixture: Fixture, llm: MatrixEntry, matrix: Matrix, project: { projectId: string; projectDir: string }, projectsDir: string, deps: ClipEvalDeps) {
  const transcriber = matrix.clipTranscriber;
  // the transcriber options again, or the transcribe stage would see new settings and rerun
  const argv = ["--project", project.projectId, "--projects-dir", projectsDir, ...(transcriber?.args ?? []), ...llm.args];
  const { result } = await drive(argv, deps, { prompt: transcriber?.prompt });
  if (result.exitCode !== 0) return { clips: [], error: failure(result) };

  const outDir = join(deps.runsDir, "clips", fixture.language, fixture.name, llm.slug);
  await rm(outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows can briefly lock just-rendered files
  await mkdir(outDir, { recursive: true });
  const clips: RatedClip[] = [];
  for (const file of result.exports.filter((path) => path.endsWith(".meta.json"))) {
    const meta = await readJsonFile(file, ExportMetaSchema, deps.log);
    const first = meta?.files[0];
    if (!meta || !first) continue;
    const video = join(outDir, `${meta.clipId}.mp4`);
    await copyFile(join(project.projectDir, ...first.video.split("/")), video);
    await copyFile(file, join(outDir, `${meta.clipId}.meta.json`));
    clips.push({ language: fixture.language, fixture: fixture.name, llm: llm.label, clipId: meta.clipId, title: meta.title, hook: meta.hook, video });
  }
  return { clips };
}

async function runClipEval(fixtures: readonly Fixture[], matrix: Matrix, deps: ClipEvalDeps) {
  const runs: EvalClipRuns["runs"] = [];
  const clips: RatedClip[] = [];
  for (const fixture of fixtures) {
    const projectsDir = join(deps.runsDir, "clips", fixture.language, fixture.name, "project");
    await mkdir(projectsDir, { recursive: true });
    let project: { projectId: string; projectDir: string };
    try {
      project = await transcribe(fixture, matrix, projectsDir, deps);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error); // already names the stage
      for (const llm of matrix.llms) runs.push({ language: fixture.language, fixture: fixture.name, llm: llm.label, clips: 0, error: message });
      continue;
    }
    for (const llm of matrix.llms) {
      if (deps.signal.aborted) break;
      deps.log.info(`${fixture.language}/${fixture.name}: ${llm.label}`);
      const made = await clipsFor(fixture, llm, matrix, project, projectsDir, deps);
      clips.push(...made.clips);
      runs.push({ language: fixture.language, fixture: fixture.name, llm: llm.label, clips: made.clips.length, ...(made.error ? { error: made.error } : {}) });
    }
  }
  const llms: EvalClipRuns["llms"] = [];
  for (const llm of matrix.llms) {
    if (deps.signal.aborted) break;
    llms.push({ label: llm.label, slug: llm.slug, languageCheck: await deps.languageCheck(llm) });
  }
  const report: EvalClipRuns = { schemaVersion: 1, llms, runs };
  return { report, clips };
}

// a filled sheet is never overwritten by accident; checked before the long runs too
async function assertNoRatings(ratingsDir: string, options: { fresh: boolean }) {
  if (options.fresh) return;
  for (const language of LANGUAGE_CODES) {
    const files = await readdir(join(ratingsDir, language)).catch(() => []);
    if (files.some((file) => RATING_FILE.test(file))) {
      throw new Error(`${join(ratingsDir, language)} already has rating sheets. Score them first (--score), or pass --fresh to start over.`);
    }
  }
}

// raters get only ratings/<lang>/: the clips under blind IDs and an empty sheet
async function writeRatingSheets(clips: readonly RatedClip[], ratingsDir: string, random: () => number, options: { fresh: boolean }) {
  await assertNoRatings(ratingsDir, options);
  await rm(ratingsDir, { recursive: true, force: true });
  const assigned = assignBlindIds(clips, random);
  for (const language of LANGUAGE_CODES) {
    const mine = assigned.filter((item) => item.clip.language === language);
    if (mine.length === 0) continue;
    const dir = join(ratingsDir, language);
    await mkdir(dir, { recursive: true });
    for (const { id, clip } of mine) await copyFile(clip.video, join(dir, `${id}.mp4`));
    await writeFile(join(dir, "ratings.csv"), ratingSheetCsv(mine), "utf8");
  }
  const key: EvalRatingKey = {
    schemaVersion: 1,
    entries: assigned.map(({ id, clip }) => ({ id, language: clip.language, fixture: clip.fixture, llm: clip.llm, clipId: clip.clipId })),
  };
  return key;
}

export { assertNoRatings, RATING_FILE, runClipEval, writeRatingSheets };
export type { CheckStatus, ClipEvalDeps };
