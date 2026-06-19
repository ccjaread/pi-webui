import { getCompletedUploads } from "./upload-manifest.js";
import type { ExtensionFactory, BeforeAgentStartEvent, BeforeAgentStartEventResult } from "@earendil-works/pi-coding-agent";

/**
 * Build extension factories for a given workspace.
 * Returns an array suitable for DefaultResourceLoaderOptions.extensionFactories.
 */
export function buildExtensionFactories(
  workspacePath: string | undefined,
): ExtensionFactory[] {
  const factories: ExtensionFactory[] = [];
  if (workspacePath) {
    const ws = workspacePath;
    const factory: ExtensionFactory = (pi) => {
      pi.on("before_agent_start", async (event: BeforeAgentStartEvent): Promise<BeforeAgentStartEventResult | void> => {
        const uploads = await getCompletedUploads(ws);
        if (uploads.length === 0) return;

        const lines = [
          "<uploaded_files>",
          "用户上传了以下文件，内容已转换为 Markdown 格式。可以使用 read 工具读取完整内容：",
        ];
        for (const u of uploads) {
          lines.push(`- ${u.fileName} → ${u.mdPath}`);
        }
        lines.push("</uploaded_files>");
        const ctx = lines.join("\n");

        const current = event.systemPrompt;
        if (current.includes("<uploaded_files>")) return;
        return { systemPrompt: `${current}\n\n${ctx}` };
      });
    };
    factories.push(factory);
  }
  return factories;
}
