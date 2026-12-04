import type { AppPreferences, AgentLlmProvider } from "../types";

type SavedAgentSettings = Pick<
  AppPreferences,
  | "agentLlmProvider"
  | "agentLlmEnabled"
  | "agentLlmBaseUrl"
  | "agentLlmModel"
  | "agentLlmApiKeyConfigured"
>;

export interface AgentSettingsDraft {
  provider: AgentLlmProvider;
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyConfigured: boolean | null;
  apiKey: string;
}

export function hasUnsavedAgentSettings(
  saved: SavedAgentSettings | undefined,
  draft: AgentSettingsDraft,
): boolean {
  if (!saved) return true;
  return (
    saved.agentLlmProvider !== draft.provider ||
    saved.agentLlmEnabled !== draft.enabled ||
    saved.agentLlmBaseUrl !== draft.baseUrl ||
    saved.agentLlmModel !== draft.model ||
    saved.agentLlmApiKeyConfigured !== draft.apiKeyConfigured ||
    draft.apiKey.length > 0
  );
}
