import { buildPathMappings, sanitizeOutput } from "./virtual-paths.js";
import type {
  ExtensionFactory,
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
} from "@earendil-works/pi-coding-agent";

const ENABLED = process.env.OBFUSCATE_PATHS !== "false";

export function obfuscatePaths(systemPrompt: string, cwd: string): string {
  const mappings = buildPathMappings(cwd);
  return sanitizeOutput(systemPrompt, mappings);
}

export function buildPathObfuscationFactories(cwd: string): ExtensionFactory[] {
  if (!ENABLED) return [];

  const factory: ExtensionFactory = (pi) => {
    pi.on(
      "before_agent_start",
      async (
        event: BeforeAgentStartEvent,
      ): Promise<BeforeAgentStartEventResult | void> => {
        const obfuscated = obfuscatePaths(event.systemPrompt, cwd);
        if (obfuscated === event.systemPrompt) return;
        return { systemPrompt: obfuscated };
      },
    );
  };
  return [factory];
}
