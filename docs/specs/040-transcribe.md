# SPEC-040: Transcribe

| | |
|---|---|
| **Status** | Done, except the fixture run (needs `fixtures/*/short.mp4` and the models, see Implementation notes) |
| **Milestone** | M1 |
| **Depends on** | SPEC-001, SPEC-030, SPEC-110 (transcription providers) |
| **Code** | `src/main/pipeline/transcribe/` (`index.ts`, `chunks.ts`, `wav.ts`, `clean.ts` + tests), `src/main/media/whisper.ts`, `src/main/ai/transcription.ts`, `src/main/ai/transcribeError.ts` |

## Goal

Turn `audio_16k.wav` into timed words in the project language, locally (whisper.cpp) or with a
cloud provider, resumably and without the garbage Whisper sometimes produces.

## Non-goals

Speaker diarization (later, for split layouts). Translation. Real-time transcription.

## Output

`stages/transcript.json` (`TranscriptSchema`):

```ts
{
  schemaVersion: 1,
  language: "bn" | "en" | "hi",
  provider: string, model: string,
  durationSec: number,
  words: Array<{ w: string; s: number; e: number; p?: number }>, // text, start, end, confidence
  scriptCheck: { ok: true } | { ok: false; reason: string },
  warnings: string[]
}
```

## Providers

Behind one interface so the stage doesn't care which runs:

```ts
type Transcriber = {
  id: string; model: string;   // provenance in transcript.json and part of the stage settingsKey
  maxParallel: number;         // R5: 1 for local, 3 for cloud
  transcribeChunk(input: { wavPath: string; language: LanguageCode; prompt?: string;
                           signal: AbortSignal; onProgress: (f: number) => void })
    : Promise<{ words: Word[]; warnings: string[] }>; // times relative to the chunk
};
```

Failures the stage must tell apart are thrown as `TranscribeError` with a `code`:
`model-missing`, `auth`, `too-large`, `failed`.

1. **Local — whisper.cpp** (`whisper-cli`): model file `<modelsDir>/ggml-<model>.bin` (whisper.cpp's
   own file names); GPU build when available. Full JSON output (`-ojf`), which carries per-token
   text bytes, times and probabilities.
2. **Cloud — OpenAI-compatible transcription endpoint** (Groq, OpenAI): `verbose_json` with word
   timestamps. Base URL, model and key come from SPEC-110.

## Rules

- R1. **Always pass the language explicitly** (`LANGUAGES[lang].whisperCode`). Never auto-detect here.
- R2. Pass `LANGUAGES[lang].whisperPrompt` as the initial prompt: a short native-script sentence
  ending with the right punctuation (`।` for bn/hi), which nudges Whisper to punctuate. Evaluate
  its effect in SPEC-180; remove it if it hurts.
- R3. **Chunking:** split the audio into chunks of at most 10 minutes (a 10-minute 16 kHz WAV is
  19.2 MB, under the common 25 MB upload limit). Each cut goes in the quietest 0.5 s window of
  `loudness.json` between 9 and 10 minutes after the previous cut (ties: the one nearest the
  10-minute limit), at the middle of that window. Audio of 10 minutes or less is one chunk. Chunks
  are written as temporary WAV slices (`NN.wav.tmp`); word times are offset back to the full timeline.
- R4. **Resume:** each finished chunk is cached as `stages/transcribe-chunks/NN.json` (`NN` from 01)
  with its start, end, the raw words and the stage input hash (`StageContext.inputHash`, SPEC-020).
  A rerun after a crash reuses every chunk whose hash, start and end match and transcribes the rest.
  The chunk folder is deleted once `transcript.json` is written, so `--force transcribe` really
  reruns. Cleaning (R7–R9) runs on the merged words, so it never needs a chunk cache.
- R5. Cloud: up to 3 chunks in parallel, 3 retries with exponential backoff (1, 2, 4 s, or the
  server's `Retry-After` up to 60 s) on 429, 5xx, network errors and a 5-minute request timeout,
  then fail. Local: one chunk at a time (the GPU/CPU is already saturated). When one chunk fails,
  the chunks still running are cancelled.
- R6. **Unicode safety:** whisper.cpp may emit tokens that are partial UTF-8 byte sequences for
  Bangla/Hindi, and writes them as raw bytes into its JSON. Read the JSON as bytes, join token bytes
  into words (a token starting with a space starts a new word), and only then decode. The transcript
  must contain no U+FFFD replacement characters: any left after decoding are removed, with a warning.
  Special tokens (`[_BEG_]`, `[_TT_150]`, …) are skipped. A word of only punctuation (e.g. ` ।`) is
  joined to the word before it.
- R7. Normalize every word with `normalizeText` (SPEC-001). Drop empty words.
- R8. **Hallucination guards** (silence = a 0.5 s loudness window below −50 dBFS):
  - drop words whose time range, widened by 1 s on each side, lies entirely in silence (every
    window it touches is silent). The widening matters: whisper.cpp times a sentence's last word
    into the pause after it (seen on real output: speech fell below −50 dBFS at 3.0 s, yet
    "videos." came back as 3.55–3.83 s), and without it real words were dropped;
  - collapse repetition loops: the same 3+-word phrase (up to 30 words, compared without case and
    punctuation) repeated more than 3 times in a row is kept once, with a warning that gives the
    time but not the text (warnings reach the job log);
  - drop known filler hallucinations (registry `hallucinations`, e.g. "Thank you for watching",
    "Subtitles by…") at the start or end of a chunk only if they fall in silence: more than half of
    the windows the phrase spans are silent. A match runs from the phrase's first word to the next
    sentence end (or the chunk end), so "Subtitles by the Amara.org community." goes as a whole.
- R9. Word times must be non-decreasing: clamp times to `[0, durationSec]`, clamp each start to the
  previous word's end (overlaps are usually < 50 ms). A word left with no time (whisper.cpp gives
  zero-length tokens, or an overlap swallowed it) borrows time up to the next word's start, at most
  0.5 s. Then drop words with `e <= s`.
- R10. Run `checkTranscriptScript` (SPEC-001 R13) and store the result; the job continues with a
  warning if it fails.
- R11. **whisper-cli and non-English letters on Windows:** whisper-cli 1.9.5 reads its arguments in
  the ANSI code page, so `ভিডিও.wav` arrives as `?????.wav` and a Bangla/Hindi `--prompt` arrives
  as question marks (verified: same output as a prompt of literal `?`). So whisper-cli always runs
  with its working directory set to the chunk folder and gets relative ASCII file names; the model
  path is passed relative to it when that avoids non-ASCII folders. Before the first chunk, a probe
  checks whether this whisper-cli build receives UTF-8 arguments (a build with a UTF-8
  `activeCodePage` manifest does, SPEC-170). If not, a non-ASCII prompt is skipped with a warning,
  and a model path that still has non-ASCII letters fails with a clear message.
- R12. **Cloud punctuation:** OpenAI-compatible word timestamps come without punctuation, but
  sentence ends (`।`, `.`, `?`) matter to SPEC-050. Each word gets the punctuation that follows it
  in the response's full `text` (matched in order; a word not found there is kept as is).

## Language notes

- bn/hi: recommend `large-v3-turbo` or bigger (registry `recommendedWhisperModel`); the UI marks
  smaller models as "low quality for Bangla/Hindi". Final defaults come from SPEC-180.
- Code-mixed speech: keep English words in whatever script Whisper wrote them (SPEC-001 R10).
- Hindi output in Arabic script (Urdu) is caught by the script check.

## Errors

| Case | Behaviour |
|---|---|
| Model file missing | Stage fails: "Download the {model} model in Settings" (the CLI checks first, SPEC-160 R4) |
| whisper-cli crashes on a chunk | Retry that chunk once, then fail the stage |
| Cloud 401 / 403 | Fail: "API key rejected" (no retry) |
| Cloud 413 (file too large) | Re-split that piece in its quietest window within ±30 s of its middle and retry each half; pieces under 60 s fail |
| Cloud response without word timestamps | Fail: the model doesn't return word timestamps; pick one that does |
| Other cloud 4xx | Fail with the status and the service's message (key scrubbed) |
| `loudness.json` / `probe.json` missing or invalid | Fail: rerun ingest |

## Acceptance criteria

- [ ] bn, en and hi fixtures produce transcripts valid by schema with monotonic times. *(Test
      written in `transcribe/integration.test.ts`; it skips until `fixtures/{bn,en,hi}/short.mp4` and
      the registry's model for each language exist. The same checks pass for all three languages
      with a fake transcriber, and with the real whisper-cli on generated audio.)*
- [x] The language flag is passed explicitly for both providers (asserted on the spawned args /
      the HTTP request body).
- [x] No U+FFFD in any bn or hi transcript. *(Unit tests split Bangla and Hindi letters across
      whisper-cli tokens; any U+FFFD left is removed with a warning. Real bn/hi audio waits for the
      fixtures.)*
- [x] Chunk boundaries fall in the quietest region near each 10-minute mark (unit test on a
      synthetic loudness curve).
- [x] Killing the job after chunk 2 of 4 and rerunning transcribes only chunks 3–4.
- [x] A synthetic repetition loop is collapsed with a warning.
- [x] Cloud provider tested with recorded HTTP responses (mocked `fetch`), including 429 retry.
      *(The responses are written in OpenAI's documented `verbose_json` shape, not captured from a
      live service: no key was available. Replace them with real captures when there is one.)*
- [x] Script-check failure produces a warning but the stage succeeds.

## Test plan

- Unit: chunk planner, word merging (incl. split UTF-8 bytes), repetition collapse, silence filter.
- Recorded responses: `fixtures/recorded/transcribe/*.json`.
- Integration (skipped without binaries/models): 60–90 s fixture per language.

## Open questions

- ~~Exact whisper.cpp flags for word timing~~: answered in the implementation notes.
- Do we need VAD (whisper.cpp has VAD support in recent versions) on top of R8? Decide in SPEC-180.
- DTW token timestamps (`-dtw <model> -nfa`) instead of the default token timestamps? On `base`
  they were no better (several tokens got the same time). Evaluate on large-v3-turbo in SPEC-180.
- Non-speech tags such as `[Music]` are kept as words for now. Drop them? Decide in SPEC-180.

## Implementation notes

API (no Electron):

- `createTranscribeStage({ transcriber })` → `Stage` (`version: 1`, `readsSource: false`,
  `settingsKey`: language, `transcriber.id`, `transcriber.model`, the registry's `whisperPrompt`).
  Registered in `createPipeline`, so `PipelineDeps.transcriber` is now required.
- `createTranscriber(config, { whisperCli, modelsDir, key?, fetch?, threads? })` in
  `src/main/ai/transcription.ts` (SPEC-110's factory, transcription half) builds either
  `createWhisperTranscriber` (`media/whisper.ts`) or `createOpenAiTranscriber`. Without a key the
  cloud transcriber fails with `auth` when used, without sending anything.
- `TranscribeError` (`ai/transcribeError.ts`) with `code`: `model-missing`, `auth`, `too-large`,
  `failed`. The stage only treats `too-large` specially; the others become the stage's message.
- `StageContext.inputHash` was added for R4 (SPEC-020 updated).
- `ProjectPaths` gained `transcribeChunks` (the folder) and `transcribeAudio(label)`
  (`NN.wav.tmp`; halves of a 413 split are `NNa`, `NNb`). `runTool` gained `onStderrLine` and `cwd`.
- New schemas: `TranscribeChunkSchema`, `WhisperOutputSchema`, `OpenAiTranscriptionSchema`.
  `WHISPER_MODELS` is now a list in `languages.ts` (the `WhisperModel` type comes from it).

**Exact whisper-cli command** (1.9.5, working directory = the chunk folder):

```
whisper-cli -m <model> -f NN.wav.tmp -l <bn|en|hi> -t <threads> -ojf -of NN.wav.tmp.whisper -np -pp [--prompt <whisperPrompt>]
```

- `-ojf` (full JSON) carries per-token `text`, `offsets.from/to` (ms) and `p`; plain `-oj` has
  segments only. Token timestamps are on with `-ojf`; no `-ml`/`-sow` needed. `-np` keeps the
  log quiet but the plain-text transcript still goes to stdout (ignored); `-pp` prints
  `progress = N%` lines on stderr. whisper-cli reads `.wav.tmp` fine (it decodes by content).
- `-t` defaults to `min(8, availableParallelism())` until SPEC-155's hardware profile sets it.
- Model files use whisper.cpp's own names: `<modelsDir>/ggml-<model>.bin` (CLI:
  `resources/models/`, git-ignored). Download from `https://huggingface.co/ggerganov/whisper.cpp`.
- **DTW** (`-dtw base -nfa`): `t_dtw` stays `-1` unless flash attention is off (`-nfa`; it is on by
  default in 1.9.x). On `base` it gave several tokens the same time, so it isn't used (open question).

**R11, measured:** with the stock 1.9.5 build, `-f "…\বাংলা हिन्दी\a.wav"` fails with
`input file not found '…\????? ??????\a.wav'`, and `--prompt "आज की चर्चा…"` gives byte-identical
output to `--prompt "?? ?? ?????…"`. A copy with a UTF-8 `activeCodePage` manifest (embedded with
`mt.exe`, see SPEC-170) reads both correctly. The probe runs `whisper-cli -f clipper-utf8-probe-কখ.wav`
(no model needed, ~25 ms) and checks whether the name comes back intact in the error. With the
stock build, bn/hi run **without** the R2 prompt and the transcript says so in `warnings`.
`transcribe/integration.test.ts` runs ingest → transcribe with the real whisper-cli under a
`প্রকল্প परियोजना` folder to keep this working.

**Word assembly (R6):** the JSON is read as bytes and parsed as latin1 (one char per byte), so
JSON.parse can't damage split UTF-8; raw control bytes are blanked first (whisper-cli escapes only
`"` and `\`). Token texts are turned back into bytes, joined per word, decoded once. A word's
`s`/`e` are its first token's `from` and its tokens' latest `to`; `p` is the mean token `p`.

**Decisions and gotchas:**

- **R3 changed** from "±60 s around each 10-minute mark" to "the last 60 s before the 10-minute
  limit": the old wording allowed 11-minute chunks, which broke "at most 10 minutes" (and the
  upload size it protects). Cuts are window middles, so chunk bounds are exact multiples of 0.25 s
  and compare exactly when the cache is checked.
- **R8 silence widened by 1 s** after a real run dropped "videos." twice (whisper-cli timed it at
  3.55–3.83 s; the loudness curve is below −50 dBFS from 3.0 s). 0.5 s only kept it because the next
  sentence started soon after, so 1 s it is. With it, the same 75 s sample keeps all 157 words.
  "Mostly silent" for fillers = more than half of the phrase's 0.5 s windows below −50 dBFS.
- **Chunk cache:** raw words (full timeline) plus the transcriber's warnings, so a resumed run keeps
  "prompt skipped". Cleaning runs on the merged words each time. The folder is deleted after
  `transcript.json` is written; cancel leaves the finished chunks, and the runner removes the
  `.wav.tmp` slices. A forced rerun after a *crash* still reuses that crash's chunks (same hash).
- **Parallel cloud chunks:** the first failure aborts the others (their `fetch` gets the same
  signal) and is the error reported. 413 splits are sequential inside a chunk; pieces under 60 s fail.
- **Cloud requests:** `POST {baseUrl}/audio/transcriptions`, multipart `file` (`audio.wav`),
  `model`, `language`, `prompt`, `response_format=verbose_json`, `timestamp_granularities[]=word`,
  `temperature=0`, `Authorization: Bearer <key>`. Retries: 429, 5xx, network errors and the
  5-minute timeout, 3 times (1/2/4 s or `Retry-After` up to 60 s). 401/403 → "API key rejected".
  Error text from the service is scrubbed of the key and cut to 200 characters.
- **No speech:** an empty transcript is written with `scriptCheck: { ok: false, reason: "No words
  were transcribed" }` and the warning "No speech was found in this video." (SPEC-050 decides
  what to do with it).
- **Logs:** warnings carry times, never transcript text (a loop warning says "at 1:01"). The stage
  logs counts at info: words kept, dropped in silence, filler words.
- **No new dependency:** Node's own `fetch`, `FormData`, `Blob` and `AbortSignal.any/timeout`.

Measured on this PC (whisper-cli 1.9.5 CPU build, 8 threads, `base`): a 75 s English sample
transcribes in 3.9 s. `large-v3-turbo` and real bn/hi audio are SPEC-180's job.

Tests:

- Unit: `media/whisper.test.ts` (args per language, real recorded output
  `fixtures/recorded/transcribe/whisper-cli-1.9.5-en.json`, split UTF-8 in bn/hi, prompt kept or
  skipped, retry, model missing), `ai/transcription.test.ts` (mocked `fetch` with
  `fixtures/recorded/transcribe/openai-verbose-{bn,en,hi}.json`: request fields, 429/5xx/network
  retries, 401/403/413/400, malformed JSON, cancel during backoff; R12), `transcribe/chunks.test.ts`,
  `wav.test.ts`, `clean.test.ts`, `index.test.ts` (fake transcriber: three languages, resume after
  cancel during chunk 3 of 4, cache keyed by hash, loops, script check, 413 split, parallel limit
  and first-failure cancel, progress notes).
- Integration (`transcribe/integration.test.ts`): the Unicode-folder smoke test runs whenever
  ffmpeg, ffprobe, whisper-cli and any model exist; the fixture test per language skips until
  `fixtures/{bn,en,hi}/short.mp4` and that language's registry model exist.
- The final `rm` of `stages/transcribe-chunks` uses `maxRetries: 10, retryDelay: 200`. Without it,
  Windows (Defender/indexer holding the just-deleted slices) failed about every second forced run with
  `EBUSY: rmdir ... transcribe-chunks`, after the transcript was already written.
