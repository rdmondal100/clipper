// SPEC-180: transcription accuracy (WER/CER) and speed (RTF) for every fixture × matrix transcriber.
//   npm run eval:transcripts -- [--matrix <file>] [--lang en[,hi]] [--note "RTX 3060 12 GB"]
// The work lives in scripts/eval/ (tested); this file only touches the process.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { findFixtures, parseLanguages, parseMatrix, resultsSuffix } from "./eval/matrix";
import { transcriptTable } from "./eval/report";
import { runTranscriptEval } from "./eval/runTranscripts";

const appDir = resolve(import.meta.dirname, "..");
const evalDir = join(appDir, "fixtures", "eval");
const envFile = join(appDir, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values } = parseArgs({ options: { matrix: { type: "string" }, note: { type: "string" }, lang: { type: "string" } } });
const languages = parseLanguages(values.lang);
const suffix = resultsSuffix(languages);
const matrixPath = resolve(process.env.INIT_CWD || process.cwd(), values.matrix ?? join(evalDir, "matrix.json"));

const log = {
  debug: () => {},
  info: (message: string) => console.log(message),
  warn: (message: string) => console.warn(`warning: ${message}`),
  error: (message: string) => console.error(`error: ${message}`),
};

const controller = new AbortController();
process.once("SIGINT", () => {
  log.warn("Stopping after the current run… press Ctrl+C again to quit at once.");
  controller.abort();
});

async function main() {
  const matrix = parseMatrix(JSON.parse(await readFile(matrixPath, "utf8")));
  if (matrix.transcribers.length === 0) throw new Error(`No transcribers in ${matrixPath}.`);
  const { found, missing } = await findFixtures(join(appDir, "fixtures"), languages);
  if (missing.length > 0) log.warn(`Skipping missing fixtures: ${missing.join(", ")}`);
  if (found.length === 0) throw new Error("No fixture videos found. See fixtures/README.md.");

  const results = await runTranscriptEval(found, matrix.transcribers, {
    appDir,
    env: process.env,
    signal: controller.signal,
    log,
    runsDir: join(evalDir, "runs"),
  });

  const cpu = cpus();
  const machine = `${cpu[0]?.model.trim() ?? "unknown CPU"}, ${cpu.length} threads, ${Math.round(totalmem() / 2 ** 30)} GB RAM${values.note ? `, ${values.note}` : ""}`;
  const resultsDir = join(evalDir, "results");
  await mkdir(resultsDir, { recursive: true });
  const date = new Date().toISOString();
  await writeFile(join(resultsDir, `transcripts${suffix}.json`), `${JSON.stringify({ schemaVersion: 1, date, machine, results }, null, 2)}\n`, "utf8");
  const table = transcriptTable(results);
  await writeFile(join(resultsDir, `transcripts${suffix}.md`), `Measured ${date.slice(0, 10)} on ${machine}.\n\n${table}\n`, "utf8");
  console.log(`\n${table}\n\nWritten to ${join(resultsDir, `transcripts${suffix}.md`)}`);
  return controller.signal.aborted ? 130 : 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    log.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
