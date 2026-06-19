import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { mkdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, basename } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { getWorkspace, getWorkspacePath } from "../lib/workspace-manager.js";

import { addManifestEntry, updateEntryStatus, readManifest, removeManifestEntry, reconcileManifest, findByHash, findByName } from "../lib/upload-manifest.js";
import { processFile } from "../lib/ocr-service.js";
import { validateWorkspacePath } from "../lib/sandbox/path-validator.js";
import { sandboxWriteBuffer } from "../lib/sandbox/operations.js";
import { SANDBOX_MAX_FILE_SIZE } from "../lib/sandbox/config.js";
import { checkWorkspaceAccess } from "../lib/check-access.js";
import { getGlobalStore } from "../lib/db/index.js";

// In-memory jobs for real-time polling (transient, per-upload)
interface PollJob {
  id: string;
  workspaceId: string;
  fileName: string;
  mdPath: string;
  status: "processing" | "completed" | "failed";
  error?: string;
  createdAt: number;
  progress?: { totalPages: number; currentPage: number };
}

const TTL_MS = 10 * 60 * 1000;
let pollJobs = new Map<string, PollJob>();

function pruneJobs(): void {
  const now = Date.now();
  for (const [id, job] of pollJobs) {
    if (now - job.createdAt > TTL_MS) pollJobs.delete(id);
  }
}

export async function uploadRoutes(fastify: FastifyInstance) {
  await fastify.register(multipart, { limits: { fileSize: SANDBOX_MAX_FILE_SIZE, fields: 10, fieldSize: 1024 * 1024, parts: 20 } });

  // POST /api/workspaces/:workspaceId/uploads
  fastify.post<{
    Params: { workspaceId: string };
  }>("/api/workspaces/:workspaceId/uploads", async (request, reply) => {
    const { workspaceId } = request.params;
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const workspaceInfo = await getWorkspace(workspaceId);
    if (!workspaceInfo) {
      return reply.code(404).send({ error: "Workspace not found" });
    }

    const data = await request.file();
    if (!data) {
      return reply.code(400).send({ error: "No file provided" });
    }

    const buffer = await data.toBuffer();
    const rawFileName = data.filename;
    const workspace = getWorkspacePath(workspaceId);

    // Sanitize filename to prevent path traversal
    const fileName = basename(rawFileName).replace(/[\x00-\x1f\x7f]/g, "").replace(/\.\./g, "");
    if (!fileName || fileName.startsWith(".")) {
      return reply.code(400).send({ error: "Invalid filename" });
    }

    // Validate target path is within workspace
    const originalPath = join(workspace, fileName);
    const pathCheck = validateWorkspacePath(originalPath, workspace, "write");
    if (!pathCheck.ok) {
      return reply.code(403).send({ error: `Path validation failed: ${pathCheck.reason}` });
    }

    // Enforce sandbox file size limit (consistent with agent write operations)
    if (buffer.byteLength > SANDBOX_MAX_FILE_SIZE) {
      return reply.code(413).send({ error: `File too large: ${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB exceeds ${(SANDBOX_MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB sandbox limit` });
    }

    // Compute MD5 hash for deduplication
    const fileHash = createHash("md5").update(buffer).digest("hex");

    // Check for duplicate
    const existing = await findByHash(workspace, fileHash);
    if (existing) {
      return {
        status: "duplicate",
        existingFileName: existing.fileName,
        existingMdPath: existing.mdPath,
        fileHash,
      };
    }

    // Save original to workspace root — use sandboxWriteBuffer with O_NOFOLLOW
    // to prevent writing through symlinks (consistent with sandbox write operations).
    sandboxWriteBuffer(pathCheck.realPath, buffer);

    // Ensure .assets directory exists
    const assetsDir = join(workspace, ".assets");
    await mkdir(assetsDir, { recursive: true });

    const mdPath = join(".assets", `${fileName}.md`);
    const mdAbsPath = join(workspace, mdPath);

    // Validate md output path stays within workspace
    const mdPathCheck = validateWorkspacePath(mdAbsPath, workspace, "write");
    if (!mdPathCheck.ok) {
      return reply.code(403).send({ error: `MD path validation failed: ${mdPathCheck.reason}` });
    }

    // Create in-memory poll job
    pruneJobs();
    const pollJob: PollJob = {
      id: randomUUID(),
      workspaceId,
      fileName,
      mdPath,
      status: "processing",
      createdAt: Date.now(),
    };
    pollJobs.set(pollJob.id, pollJob);

    // Add to persistent manifest as "processing"
    await addManifestEntry(workspace, {
      fileName,
      mdPath,
      status: "processing",
      uploadedAt: new Date().toISOString(),
      fileHash,
    });

    // Process in background
    processFile(buffer, fileName, (progress) => {
      pollJob.progress = progress;
    })
      .then(async (markdown) => {
        console.log(`[OCR] 文件处理完成 (${fileName}), 结果长度: ${markdown.length}`);
        sandboxWriteBuffer(mdPathCheck.realPath, Buffer.from(markdown, "utf-8"));
        pollJob.status = "completed";
        await updateEntryStatus(workspace, fileName, "completed");
      })
      .catch(async (err) => {
        console.error(`[OCR] 文件处理失败 (${fileName}):`, err instanceof Error ? err.message : String(err));
        // Sanitize error message to avoid leaking internal paths/URLs
        const rawMsg = String(err?.message ?? err);
        const safeMsg = rawMsg.replace(/\/[^\s]+/g, "[path]").replace(/https?:\/\/[^\s]+/g, "[url]");
        pollJob.status = "failed";
        pollJob.error = safeMsg;
        await updateEntryStatus(workspace, fileName, "failed", safeMsg);
      });

    return { jobId: pollJob.id, fileName, status: "processing", mdPath };
  });

  // GET /api/workspaces/:workspaceId/uploads/status
  fastify.get<{
    Params: { workspaceId: string };
  }>("/api/workspaces/:workspaceId/uploads/status", async (request, reply) => {
    const { workspaceId } = request.params;
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const workspaceInfo = await getWorkspace(workspaceId);
    if (!workspaceInfo) {
      return reply.code(404).send({ error: "Workspace not found" });
    }

    const workspacePath = getWorkspacePath(workspaceId);
    // Merge: in-memory poll jobs (processing) + persistent manifest (completed/failed)
    // Auto-reconcile: pick up any .md files that were written but not tracked
    await reconcileManifest(workspacePath);
    pruneJobs();
    const activeJobs = Array.from(pollJobs.values()).filter((j) => j.workspaceId === workspaceId);
    const manifest = await readManifest(workspacePath);

    // Start with manifest entries, override with active poll jobs
    const result = manifest.map((m) => {
      const active = activeJobs.find((j) => j.fileName === m.fileName);
      return {
        id: active?.id ?? "",
        fileName: m.fileName,
        mdPath: m.mdPath,
        status: (active?.status ?? m.status) as string,
        error: active?.error ?? m.error,
        progress: active?.progress,
      };
    });

    console.log(`[Upload] status poll: ${JSON.stringify(result.map((r) => ({ fileName: r.fileName, status: r.status })))}`);
    return { uploads: result };
  });

  // GET /api/workspaces/:workspaceId/uploads/status/:jobId
  fastify.get<{
    Params: { workspaceId: string; jobId: string };
  }>("/api/workspaces/:workspaceId/uploads/status/:jobId", async (request, reply) => {
    const { workspaceId, jobId } = request.params;
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const job = pollJobs.get(jobId);
    if (!job) {
      return reply.code(404).send({ error: "Job not found" });
    }
    if (job.workspaceId !== workspaceId) {
      return reply.code(403).send({ error: "Job does not belong to this workspace" });
    }
    return {
      id: job.id,
      fileName: job.fileName,
      mdPath: job.mdPath,
      status: job.status,
      error: job.error,
      progress: job.progress,
    };
  });

  // GET /api/workspaces/:workspaceId/uploads/check/:fileName — check file MD status
  fastify.get<{
    Params: { workspaceId: string; fileName: string };
  }>("/api/workspaces/:workspaceId/uploads/check/:fileName", async (request, reply) => {
    const { workspaceId, fileName } = request.params;
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const workspaceInfo = await getWorkspace(workspaceId);
    if (!workspaceInfo) {
      return reply.code(404).send({ error: "Workspace not found" });
    }

    const workspacePath = getWorkspacePath(workspaceId);
    const entry = await findByName(workspacePath, fileName);
    if (!entry) {
      // Check in-memory poll jobs
      pruneJobs();
      const activeJob = Array.from(pollJobs.values()).find(
        (j) => j.workspaceId === workspaceId && j.fileName === fileName,
      );
      if (activeJob) {
        return { status: activeJob.status, mdPath: activeJob.mdPath };
      }
      return { status: "not_found" };
    }
    return { status: entry.status, mdPath: entry.mdPath };
  });

  // DELETE /api/workspaces/:workspaceId/uploads/:fileName
  fastify.delete<{
    Params: { workspaceId: string; fileName: string };
  }>("/api/workspaces/:workspaceId/uploads/:fileName", async (request, reply) => {
    const { workspaceId, fileName } = request.params;
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const workspaceInfo = await getWorkspace(workspaceId);
    if (!workspaceInfo) {
      return reply.code(404).send({ error: "Workspace not found" });
    }

    const workspace = getWorkspacePath(workspaceId);

    // Sanitize filename to prevent path traversal
    const safeName = basename(fileName).replace(/[\x00-\x1f\x7f]/g, "").replace(/\.\./g, "");
    if (!safeName || safeName.startsWith(".")) {
      return reply.code(400).send({ error: "Invalid filename" });
    }

    // Validate target path is within workspace before deletion
    const originalPath = join(workspace, safeName);
    const pathCheck = validateWorkspacePath(originalPath, workspace, "write");
    if (!pathCheck.ok) {
      return reply.code(403).send({ error: `Path validation failed: ${pathCheck.reason}` });
    }

    // Remove from manifest and delete .md file
    await removeManifestEntry(workspace, safeName);
    if (existsSync(pathCheck.realPath)) {
      await unlink(pathCheck.realPath).catch(() => {});
    }

    return { success: true, fileName: safeName };
  });
}
