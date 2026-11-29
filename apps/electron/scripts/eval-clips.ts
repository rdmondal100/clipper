// SPEC-180: clips from every matrix LLM for every fixture, blind rating sheets, and their scores.
//   npm run eval:clips -- [--matrix <file>] [--lang en[,hi]] [--fresh]    make clips and empty rating sheets
//   npm run eval:clips -- --score [--lang en[,hi]]                        score the filled sheets
// The work lives in scripts/eval/ (tested); this file only touches the process.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { EvalClipRunsSchema, EvalRatingKeySchema } from "@shared/schemas";
import { createScrubbingLogger, createStructuredAI, testConnection } from "../src/main/ai";
import { readJsonFile } from "../src/main/pipeline/project";
import { parseClipArgs } from "./cli/args";
import { llmConfig, llmKey } from "./cli/run";
import { findFixtures, parseLanguages, parseMatrix, resultsSuffix } from "./eval/matrix";
import type { MatrixEntry } from "./eval/matrix";
import { seededRandom, scoreRatings } from "./eval/ratings";
import { clipTable } from "./eval/report";
import { assertNoRatings, RATING_FILE, runClipEval, writeRatingSheets } from "./eval/runClips";
import type { CheckStatus } from "./eval/runClips";

const appDir = resolve(import.meta.dirname, "..");
const evalDir = join(appDir, "fixtures", "eval");
const runsDir = join(evalDir, "runs");
const ratingsDir = join(runsDir, "ratings");
const resultsDir = join(evalDir, "results");
const { values } = parseArgs({
  options: { matrix: { type: "string" }, score: { type: "boolean", default: false }, fresh: { type: "boolean", default: false }, lang: { type: "string" } },
});
const languages = parseLanguages(values.lang);
const suffix = resultsSuffix(languages);
const files = {
  runs: join(resultsDir, `clips${suffix}.json`),
  key: join(resultsDir, `ratings-key${suffix}.json`),
  table: join(resultsDir, `clips${suffix}.md`),
};
const envFile = join(appDir, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const matrixPath = resolve(process.env.INIT_CWD || process.cwd(), values.matrix ?? join(evalDir, "matrix.json"));

const SECRET_ENV = ["CLIPPER_ANTHROPIC_KEY", "CLIPPER_OPENAI_KEY", "CLIPPER_GOOGLE_KEY", "CLIPPER_OPENAI_COMPAT_KEY", "CLIPPER_TRANSCRIBE_KEY"];
// SPEC-110 R6: no key reaches the terminal, whatever a provider puts in an error
const log = createScrubbingLogger(
  {
    debug: () => {},
    info: (message: string) => console.log(message),
    warn: (message: string) => console.warn(`warning: ${message}`),
    error: (message: string) => console.error(`error: ${message}`),
  },
  () => SECRET_ENV.map((name) => process.env[name]),
);

const controller = new AbortController();
process.once("SIGINT", () => {
  log.warn("Stopping after the current run… press Ctrl+C again to quit at once.");
  controller.abort();
});

// SPEC-110 R7, the same check as the app's "Test connection"
async function languageCheck(entry: MatrixEntry): Promise<Record<LanguageCode, CheckStatus>> {
  const parsed = parseClipArgs(["fixture.mp4", "--lang", "en", ...entry.args]);
  const choice = parsed.kind === "run" ? parsed.args.llm : undefined;
  if (!choice) throw new Error(`${entry.label}: needs --llm.`);
  const ai = createStructuredAI(llmConfig(choice), { key: llmKey(choice.kind, process.env), log });
  const report = await testConnection(ai, { signal: controller.signal });
  return Object.fromEntries(LANGUAGE_CODES.map((language) => [language, report.languages[language].status])) as Record<LanguageCode, CheckStatus>;
}

async function makeClips() {
  const matrix = parseMatrix(JSON.parse(await readFile(matrixPath, "utf8")));
  if (matrix.llms.length === 0) throw new Error(`No LLMs in ${matrixPath}.`);
  await assertNoRatings(ratingsDir, { fresh: values.fresh });
  const { found, missing } = await findFixtures(join(appDir, "fixtures"), languages);
  if (missing.length > 0) log.warn(`Skipping missing fixtures: ${missing.join(", ")}`);
  if (found.length === 0) throw new Error("No fixture videos found. See fixtures/README.md.");

  const { report, clips } = await runClipEval(found, matrix, { appDir, env: process.env, signal: controller.signal, log, runsDir, languageCheck });
  for (const run of report.runs.filter((item) => item.error)) log.warn(`${run.language}/${run.fixture} with ${run.llm}: ${run.error}`);
  const key = await writeRatingSheets(clips, ratingsDir, seededRandom(Date.now()), { fresh: values.fresh });

  await mkdir(resultsDir, { recursive: true });
  await writeFile(files.runs, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(files.key, `${JSON.stringify(key, null, 2)}\n`, "utf8");
  console.log(`\n${clips.length} clips ready for rating in ${ratingsDir}\\<lang>.`);
  console.log("Give each rater only their language's folder. Each fills would_post (y/n) and title_1_5 in a copy named ratings-<name>.csv");
  console.log("(Excel: save as \"CSV UTF-8\"). Then run: npm run eval:clips -- --score");
  return controller.signal.aborted ? 130 : 0;
}

async function score() {
  const key = await readJsonFile(files.key, EvalRatingKeySchema, log);
  const runs = await readJsonFile(files.runs, EvalClipRunsSchema, log);
  if (!key || !runs) throw new Error(`Run "npm run eval:clips" first: ${files.key} or ${files.runs} is missing or damaged.`);
  const sheets: Array<{ name: string; text: string }> = [];
  for (const language of languages) {
    const names = (await readdir(join(ratingsDir, language)).catch(() => [])).filter((name) => RATING_FILE.test(name));
    for (const name of names) sheets.push({ name: `${language}/${name}`, text: await readFile(join(ratingsDir, language, name), "utf8") });
  }
  const { scores, problems } = scoreRatings(sheets, key);
  for (const problem of problems) log.warn(problem);
  const table = clipTable(scores, runs);
  await writeFile(files.table, `${table}\n`, "utf8");
  console.log(`\n${table}\n\nRead ${sheets.length} sheets. Written to ${files.table}`);
  return problems.length > 0 ? 1 : 0;
}

(values.score ? score() : makeClips()).then(
  (code) => process.exit(code),
  (error: unknown) => {
    log.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
