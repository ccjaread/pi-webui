/** Built-in tool names available for selection in Agent Settings. */
export const BUILTIN_TOOLS: string[] = [
  "read", "bash", "edit", "write", "grep", "find", "ls",
];

/** Default tool selection when no persisted settings exist. */
export const DEFAULT_TOOL_NAMES: string[] = ["read", "bash", "edit", "write"];
