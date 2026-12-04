import { describe, expect, it } from "vitest";
import type { AppPreferences } from "../types";
import { hasUnsavedAgentSettings, type AgentSettingsDraft } from "./agentSettings";

const saved: Pick<
  AppPreferences,
  | "agentLlmProvider"
  | "agentLlmEnabled"
  | "agentLlmBaseUrl"
  | "agentLlmModel"
  | "agentLlmApiKeyConfigured"
> = {
  agentLlmProvider: "ollama",
  agentLlmEnabled: true,
  agentLlmBaseUrl: "http://localhost:11434/v1",
  agentLlmModel: "qwen3.5:0.8b",
  agentLlmApiKeyConfigured: null,
};

const draft: AgentSettingsDraft = {
  provider: saved.agentLlmProvider,
  enabled: saved.agentLlmEnabled,
  baseUrl: saved.agentLlmBaseUrl,
  model: saved.agentLlmModel,
  apiKeyConfigured: saved.agentLlmApiKeyConfigured,
  apiKey: "",
};

describe("hasUnsavedAgentSettings", () => {
  it("allows testing when the selected engine matches saved preferences", () => {
    expect(hasUnsavedAgentSettings(saved, draft)).toBe(false);
  });

  it("requires saving a changed provider before testing", () => {
    expect(hasUnsavedAgentSettings(saved, { ...draft, provider: "claude-code" })).toBe(true);
  });

  it("requires saving an entered API key without treating its value as configured", () => {
    expect(hasUnsavedAgentSettings(saved, { ...draft, apiKey: "temporary-key" })).toBe(true);
  });

  it("keeps an unknown legacy Keychain status unchanged without reading it", () => {
    expect(hasUnsavedAgentSettings(saved, draft)).toBe(false);
  });

  it("requires saved preferences to load before testing", () => {
    expect(hasUnsavedAgentSettings(undefined, draft)).toBe(true);
  });
});
