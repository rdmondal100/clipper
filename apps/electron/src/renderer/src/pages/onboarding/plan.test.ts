import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@shared/languages";
import { preferredOllamaModel, recommendedModels, slowOnThisPc } from "./plan";

describe("onboarding plan (SPEC-155 R21)", () => {
  it("groups the chosen languages by their recommended model, without duplicates", () => {
    const rows = recommendedModels(["bn", "en", "hi"]);
    const models = rows.map((row) => row.model);
    expect(new Set(models).size).toBe(models.length);
    for (const code of ["bn", "en", "hi"] as const) {
      expect(rows.find((row) => row.languages.includes(code))?.model).toBe(LANGUAGES[code].recommendedWhisperModel);
    }
  });

  it("lists only the models of the chosen languages", () => {
    expect(recommendedModels(["en"])).toEqual([{ model: LANGUAGES.en.recommendedWhisperModel, languages: ["en"] }]);
    expect(recommendedModels(["hi"])).toEqual([{ model: LANGUAGES.hi.recommendedWhisperModel, languages: ["hi"] }]);
    expect(recommendedModels(["bn"])).toEqual([{ model: LANGUAGES.bn.recommendedWhisperModel, languages: ["bn"] }]);
  });

  it("warns only for models over 1 GB on the lite profile", () => {
    expect(slowOnThisPc("lite", "large-v3-turbo")).toBe(true);
    expect(slowOnThisPc("lite", "small")).toBe(false);
    expect(slowOnThisPc("balanced", "large-v3-turbo")).toBe(false);
  });

  it("prefers the profile's Ollama model, else the first installed", () => {
    expect(preferredOllamaModel("lite", ["llama3:8b", "qwen3:4b"])).toBe("qwen3:4b");
    expect(preferredOllamaModel("balanced", ["gemma3:12b", "qwen3:8b"])).toBe("qwen3:8b");
    expect(preferredOllamaModel("power", ["llama3:8b"])).toBe("llama3:8b");
    expect(preferredOllamaModel("power", [])).toBeUndefined();
  });
});
