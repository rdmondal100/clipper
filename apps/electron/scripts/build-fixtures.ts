// SPEC-180: build the bn/en/hi fixture videos and their exact reference transcripts from Google FLEURS
// (CC-BY-4.0). Put <code>.test.tsv and <code>.test.tar.gz (bn_in, hi_in, en_us) in one folder, then:
//   npm run build:fixtures -- --from <folder>
// The plan lives in scripts/fixtures/ (tested); this file touches files and processes.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { parseArgs } from "node:util";
import type { LanguageCode } from "@shared/languages";
import { wavHeader } from "../src/main/pipeline/transcribe/wav";
import { resolveBinDir } from "./bins/binDir";
import { seededRandom } from "./eval/ratings";
import { parseFleursTsv, planFixtures, referenceFile, SAMPLE_RATE } from "./fixtures/plan";
import type { FixturePlan, FleursRow } from "./fixtures/plan";
import { fixtureFfmpegArgs, hasVoice, renderTrack } from "./fixtures/render";
import { decodeMonoWav, normalizeSpeech } from "./fixtures/wav";

const run = promisify(execFile);
const appDir = resolve(import.meta.dirname, "..");
const FLEURS: Record<LanguageCode, string> = { bn: "bn_in", en: "en_us", hi: "hi_in" };
// what each language's code-mixed fixture mixes in
const OTHER: Record<LanguageCode, LanguageCode> = { bn: "en", en: "hi", hi: "en" };
const SEED = 180; // same seed, same fixtures
const SPEECH_DBFS = -20; // every sentence at one level, like one recording session

const { values } = parseArgs({ options: { from: { type: "string" } } });
if (!values.from) {
  console.error("usage: npm run build:fixtures -- --from <folder with FLEURS test.tsv and test.tar.gz files>");
  process.exit(2);
}
const from = resolve(process.env.INIT_CWD || process.cwd(), values.from);
const ffmpeg = join(resolveBinDir({ env: process.env, cwd: appDir, appDir }), process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

// the archive unpacks into its own folder once; files are found by name wherever tar put them
async function audioIndex(code: string) {
  const dir = join(from, code);
  if (!existsSync(dir)) {
    // Windows' own bsdtar: Git's GNU tar reads "C:" in a path as a remote host
    const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    const partial = `${dir}.partial`;
    await rm(partial, { recursive: true, force: true });
    await mkdir(partial);
    console.log(`Unpacking ${code}…`);
    await run(tar, ["-xzf", join(from, `${code}.test.tar.gz`), "-C", partial], { maxBuffer: 1 << 26 });
    await rename(partial, dir); // only a complete unpack gets the real name
  }
  const index = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".wav")) index.set(entry.name, join(entry.parentPath, entry.name));
  }
  return index;
}

async function readSamples(path: string) {
  const { sampleRate, samples } = decodeMonoWav(await readFile(path));
  if (sampleRate !== SAMPLE_RATE) throw new Error(`${path}: expected ${SAMPLE_RATE} Hz, got ${sampleRate}`);
  return normalizeSpeech(samples, SPEECH_DBFS);
}

async function writeTrack(path: string, samples: Int16Array) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  await writeFile(path, Buffer.concat([wavHeader(SAMPLE_RATE, data.length), data]));
}

async function build(plan: FixturePlan, samples: Map<string, Int16Array>, work: string) {
  const get = (file: string) => {
    const found = samples.get(file);
    if (!found) throw new Error(`missing audio ${file}`);
    return found;
  };
  const voiceA = join(work, `${plan.language}-${plan.name}-a.wav`);
  await writeTrack(voiceA, renderTrack(plan, "a", get));
  let voiceB: string | undefined;
  if (hasVoice(plan, "b")) {
    voiceB = join(work, `${plan.language}-${plan.name}-b.wav`);
    await writeTrack(voiceB, renderTrack(plan, "b", get));
  }
  const dir = join(appDir, "fixtures", plan.language);
  await run(ffmpeg, fixtureFfmpegArgs(plan, { voiceA, ...(voiceB ? { voiceB } : {}), output: join(dir, `${plan.name}.mp4`) }), { maxBuffer: 1 << 24 });
  await writeFile(join(dir, `${plan.name}.reference.txt`), referenceFile(plan), "utf8");
  console.log(`${plan.language}/${plan.name}.mp4  ${plan.durationSec.toFixed(0)} s, ${plan.utterances.length} sentences`);
}

async function main() {
  const rows = {} as Record<LanguageCode, FleursRow[]>;
  const audio = {} as Record<LanguageCode, Map<string, string>>;
  for (const language of Object.keys(FLEURS) as LanguageCode[]) {
    rows[language] = parseFleursTsv(await readFile(join(from, `${FLEURS[language]}.test.tsv`), "utf8"));
    audio[language] = await audioIndex(FLEURS[language]);
    // only sentences whose audio is really there
    rows[language] = rows[language].filter((row) => audio[language].has(row.file));
  }

  const work = join(from, "work");
  await mkdir(work, { recursive: true });
  const manifest: Array<Omit<FixturePlan, "reference"> & { reference: { start: number; end: number } }> = [];
  for (const language of Object.keys(FLEURS) as LanguageCode[]) {
    const plans = planFixtures(language, rows[language], rows[OTHER[language]], seededRandom(SEED));
    const samples = new Map<string, Int16Array>();
    for (const plan of plans) {
      for (const item of plan.utterances) {
        if (samples.has(item.file)) continue;
        const source = item.source === "native" ? language : OTHER[language];
        const path = audio[source].get(item.file);
        if (!path) throw new Error(`missing audio ${item.file}`);
        samples.set(item.file, await readSamples(path));
      }
      await build(plan, samples, work);
      manifest.push({ ...plan, reference: { start: plan.reference.start, end: plan.reference.end } });
    }
  }
  await rm(work, { recursive: true, force: true });
  // which FLEURS recordings each fixture holds, for attribution and to rebuild the same videos
  await writeFile(join(appDir, "fixtures", "fleurs-manifest.json"), `${JSON.stringify({ source: "google/fleurs test split, CC-BY-4.0", seed: SEED, fixtures: manifest }, null, 1)}\n`, "utf8");
  console.log("Done. Sources: fixtures/fleurs-manifest.json");
}

main().catch((error: unknown) => {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
