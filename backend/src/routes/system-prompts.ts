import type { FastifyInstance } from "fastify";
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync, openSync, closeSync, constants, realpathSync } from "fs";
import { join, dirname } from "path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { resolveWorkspaceCwd } from "../lib/workspace-manager.js";
import { checkWorkspaceAccess } from "../lib/check-access.js";
import { getGlobalStore } from "../lib/db/index.js";

const MAX_PROMPT_SIZE = 100 * 1024; // 100KB

/** Resolve symlinks and verify the path stays within the workspace root. */
function safeResolve(filePath: string, workspaceRoot: string): string | null {
  try {
    const resolved = realpathSync(filePath);
    if (!resolved.startsWith(workspaceRoot + "/") && resolved !== workspaceRoot) return null;
    return resolved;
  } catch {
    // File doesn't exist yet — validate the parent directory
    const parent = dirname(filePath);
    try {
      const resolvedParent = realpathSync(parent);
      if (!resolvedParent.startsWith(workspaceRoot + "/") && resolvedParent !== workspaceRoot) return null;
      return filePath;
    } catch {
      // Parent doesn't exist either — walk up to the workspace root
      if (filePath.startsWith(workspaceRoot + "/")) return filePath;
      return null;
    }
  }
}

function readPromptFile(filePath: string): string {
  if (!existsSync(filePath)) return "";
  try {
    return readFileSync(filePath, "utf-8");
  } catch {
    return "";
  }
}

function writePromptFile(filePath: string, content: string): void {
  if (!content.trim()) {
    if (existsSync(filePath)) unlinkSync(filePath);
    return;
  }
  mkdirSync(dirname(filePath), { recursive: true });
  const fd = openSync(filePath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
}

export async function systemPromptRoutes(fastify: FastifyInstance) {
  const agentDir = getAgentDir();

  // GET /api/system-prompts/global — Global SYSTEM.md
  fastify.get("/api/system-prompts/global", async (_request, reply) => {
    const filePath = join(agentDir, "SYSTEM.md");
    return reply.send({ content: readPromptFile(filePath) });
  });

  // PUT /api/system-prompts/global — Write global SYSTEM.md
  fastify.put("/api/system-prompts/global", async (request, reply) => {
    const { content } = request.body as { content: string };
    if (typeof content !== "string") {
      return reply.code(400).send({ error: "content must be a string" });
    }
    if (Buffer.byteLength(content, "utf-8") > MAX_PROMPT_SIZE) {
      return reply.code(413).send({ error: `Content exceeds ${(MAX_PROMPT_SIZE / 1024)}KB limit` });
    }
    const filePath = join(agentDir, "SYSTEM.md");
    writePromptFile(filePath, content);
    return reply.send({ success: true });
  });

  // GET /api/system-prompts/global-append — Global APPEND_SYSTEM.md
  fastify.get("/api/system-prompts/global-append", async (_request, reply) => {
    const filePath = join(agentDir, "APPEND_SYSTEM.md");
    return reply.send({ content: readPromptFile(filePath) });
  });

  // PUT /api/system-prompts/global-append — Write global APPEND_SYSTEM.md
  fastify.put("/api/system-prompts/global-append", async (request, reply) => {
    const { content } = request.body as { content: string };
    if (typeof content !== "string") {
      return reply.code(400).send({ error: "content must be a string" });
    }
    if (Buffer.byteLength(content, "utf-8") > MAX_PROMPT_SIZE) {
      return reply.code(413).send({ error: `Content exceeds ${(MAX_PROMPT_SIZE / 1024)}KB limit` });
    }
    const filePath = join(agentDir, "APPEND_SYSTEM.md");
    writePromptFile(filePath, content);
    return reply.send({ success: true });
  });

  // GET /api/system-prompts?workspaceId=<id> — Workspace SYSTEM.md (read-only)
  fastify.get<{ Querystring: { workspaceId?: string } }>("/api/system-prompts", async (request, reply) => {
    const { workspaceId } = request.query;
    if (!workspaceId) return reply.code(400).send({ error: "workspaceId is required" });
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }

    const cwd = resolveWorkspaceCwd(workspaceId);
    if (!cwd) return reply.code(404).send({ error: "Workspace not found" });

    const filePath = join(cwd, ".pi", "SYSTEM.md");
    const resolved = safeResolve(filePath, cwd);
    if (!resolved) return reply.send({ content: "" });
    return reply.send({ content: readPromptFile(resolved) });
  });

  // GET /api/system-prompts/append?workspaceId=<id> — Workspace APPEND_SYSTEM.md (read-only)
  fastify.get<{ Querystring: { workspaceId?: string } }>("/api/system-prompts/append", async (request, reply) => {
    const { workspaceId } = request.query;
    if (!workspaceId) return reply.code(400).send({ error: "workspaceId is required" });
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }

    const cwd = resolveWorkspaceCwd(workspaceId);
    if (!cwd) return reply.code(404).send({ error: "Workspace not found" });

    const filePath = join(cwd, ".pi", "APPEND_SYSTEM.md");
    const resolved = safeResolve(filePath, cwd);
    if (!resolved) return reply.send({ content: "" });
    return reply.send({ content: readPromptFile(resolved) });
  });
}
