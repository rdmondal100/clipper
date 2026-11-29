// SPEC-155 M5: the official whisper.cpp model files, and provisional picks until SPEC-180
import type { WhisperModel } from "./languages";

type ModelFile = { url: string; sizeBytes: number; sha256: string };

const MODEL_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

// sizes and SHA-256 are Hugging Face's LFS values, read 2026-11-29
const WHISPER_MODEL_FILES: Record<WhisperModel, ModelFile> = {
  base: { url: `${MODEL_BASE_URL}/ggml-base.bin`, sizeBytes: 147951465, sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe" },
  small: { url: `${MODEL_BASE_URL}/ggml-small.bin`, sizeBytes: 487601967, sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b" },
  medium: { url: `${MODEL_BASE_URL}/ggml-medium.bin`, sizeBytes: 1533763059, sha256: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208" },
  "large-v3-turbo": {
    url: `${MODEL_BASE_URL}/ggml-large-v3-turbo.bin`,
    sizeBytes: 1624555275,
    sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
  },
  "large-v3": { url: `${MODEL_BASE_URL}/ggml-large-v3.bin`, sizeBytes: 3095033483, sha256: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2" },
};

// R22: provisional local LLM per hardware profile until SPEC-180 decides
const RECOMMENDED_OLLAMA_MODEL = { lite: "qwen3:4b", balanced: "qwen3:8b", power: "gemma3:12b" } as const;

const OLLAMA_DEFAULT_URL = "http://localhost:11434";

// R17: what the renderer learns about one model's download
type ModelDownloadState =
  | { model: WhisperModel; status: "downloading"; receivedBytes: number; totalBytes: number }
  | { model: WhisperModel; status: "verifying" }
  | { model: WhisperModel; status: "done" }
  | { model: WhisperModel; status: "failed"; message: string }
  | { model: WhisperModel; status: "cancelled" };

function formatGb(bytes: number) {
  return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;
}

export { formatGb, MODEL_BASE_URL, OLLAMA_DEFAULT_URL, RECOMMENDED_OLLAMA_MODEL, WHISPER_MODEL_FILES };
export type { ModelDownloadState, ModelFile };
