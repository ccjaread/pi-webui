import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { processFileFromPath } from "./ocr-service.js";
import { buildPathMappings, sanitizeOutput } from "./virtual-paths.js";

export function getDocToolDefinitions(workspacePath?: string): ToolDefinition[] {
  return [
    defineTool({
      name: "ocr_file",
      label: "OCR / Document Reader",
      description:
        "Extract text from images, PDFs, and Office documents (.docx/.xlsx/.pptx). " +
        "Converts the file content to Markdown. " +
        "Use this when the user asks you to read, analyze, or extract info from a non-text file.",
      parameters: Type.Object({
        path: Type.String({ description: "Absolute path to the file" }),
      }),
      async execute(_id, params, _signal, _onUpdate, _ctx) {
        try {
          // Sandbox: path validation is mandatory when sandbox is enabled
          let resolvedPath = params.path;
          if (!workspacePath) {
            const { isSandboxEnabled } = await import("./sandbox/config.js");
            if (isSandboxEnabled()) {
              return {
                content: [{ type: "text" as const, text: "[Sandbox] ocr_file requires workspace path" }],
                details: {},
              };
            }
          }
          if (workspacePath) {
            const { validateWorkspacePath } = await import("./sandbox/path-validator.js");
            const result = validateWorkspacePath(params.path, workspacePath, "read");
            if (!result.ok) {
              return {
                content: [{ type: "text" as const, text: `[Sandbox] ${result.reason}` }],
                details: {},
              };
            }
            // Use realPath to prevent TOCTOU via symlink
            resolvedPath = result.realPath;
          }
          const markdown = await processFileFromPath(resolvedPath);
          return { content: [{ type: "text" as const, text: markdown }], details: {} };
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Unknown error";
          let safeMsg: string;
          if (workspacePath) {
            const mappings = buildPathMappings(workspacePath);
            safeMsg = sanitizeOutput(msg, mappings);
          } else {
            safeMsg = msg.replace(/\/[^\s]+/g, "[path]");
          }
          return {
            content: [{ type: "text" as const, text: `[Error] ${safeMsg}` }],
            details: {},
          };
        }
      },
    }) as ToolDefinition,
  ];
}
