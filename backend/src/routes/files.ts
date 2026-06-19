import type { FastifyInstance } from "fastify";
import fs from "fs";
import path from "path";
import { listAllSessions } from "../lib/session-reader.js";
import { resolveWorkspaceCwd, resolveWorkspacePath, getWorkspacePath } from "../lib/workspace-manager.js";
import { createRef } from "../lib/file-ref-store.js";
import { removeManifestEntry } from "../lib/upload-manifest.js";
import { checkWorkspaceAccess } from "../lib/check-access.js";
import { getGlobalStore } from "../lib/db/index.js";

const IGNORED_NAMES = new Set([
  "node_modules", ".git", ".next", "dist", "build", "__pycache__",
  ".turbo", ".cache", "coverage", ".pytest_cache", ".mypy_cache",
  "target", "vendor", ".DS_Store", ".git",
]);

const IGNORED_SUFFIXES = [".pyc"];

const SHOW_DOTFILES = process.env.SHOW_DOTFILES === "true";

const TEXT_PREVIEW_MAX_BYTES = 256 * 1024;
const IMAGE_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/x-icon",
  ico: "image/x-icon",
  avif: "image/avif",
};

const AUDIO_EXT_TO_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  weba: "audio/webm",
  webm: "audio/webm",
};

function getExt(filePath: string): string {
  return path.basename(filePath).toLowerCase().split(".").pop() ?? "";
}

function getImageMime(filePath: string): string | null {
  return IMAGE_EXT_TO_MIME[getExt(filePath)] ?? null;
}

function getAudioMime(filePath: string): string | null {
  return AUDIO_EXT_TO_MIME[getExt(filePath)] ?? null;
}

const PDF_EXT_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
};

function getPdfMime(filePath: string): string | null {
  return PDF_EXT_TO_MIME[getExt(filePath)] ?? null;
}

const OFFICE_PREVIEW_MAX_BYTES = 20 * 1024 * 1024;

const OFFICE_EXT_TO_MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

function getOfficeMime(filePath: string): string | null {
  return OFFICE_EXT_TO_MIME[getExt(filePath)] ?? null;
}

const EXT_TO_LANGUAGE: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript",
  mjs: "javascript", cjs: "javascript", py: "python", rb: "ruby",
  go: "go", rs: "rust", java: "java", kt: "kotlin", swift: "swift",
  c: "c", cpp: "cpp", h: "c", hpp: "cpp", cs: "csharp",
  html: "html", htm: "html", css: "css", scss: "css", less: "css",
  json: "json", jsonl: "json", yaml: "yaml", yml: "yaml",
  toml: "toml", xml: "xml", md: "markdown", mdx: "markdown",
  sh: "bash", bash: "bash", zsh: "bash", fish: "bash",
  sql: "sql", graphql: "graphql", gql: "graphql",
  dockerfile: "dockerfile", tf: "hcl", hcl: "hcl",
  env: "bash", gitignore: "bash", txt: "text",
};

function getLanguage(filePath: string): string {
  const base = path.basename(filePath).toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  if (base === ".env" || base.startsWith(".env.")) return "bash";
  if (base === "makefile" || base === "gnumakefile") return "makefile";
  const ext = base.split(".").pop() ?? "";
  return EXT_TO_LANGUAGE[ext] ?? "text";
}

function streamFileToRaw(raw: import("http").ServerResponse, filePath: string, stat: fs.Stats, contentType: string, rangeHeader: string | null, corsHeaders: Record<string, string> = {}, forceDownload = false): void {
  const headers: Record<string, string> = {
    ...corsHeaders,
    "Content-Type": contentType,
    "Cache-Control": "no-cache",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  };
  const safeName = path.basename(filePath).replace(/[\r\n"]/g, "_");
  if (forceDownload) {
    headers["Content-Disposition"] = `attachment; filename="${safeName}"`;
  } else {
    // Force download for potentially dangerous file types to prevent XSS/execution
    const ext = path.extname(filePath).toLowerCase();
    const dangerousExts = [".svg", ".html", ".htm", ".xhtml", ".xml", ".xsl", ".xslt"];
    if (dangerousExts.includes(ext)) {
      headers["Content-Disposition"] = `attachment; filename="${safeName}"`;
    }
  }

  if (!rangeHeader) {
    headers["Content-Length"] = String(stat.size);
    raw.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(raw);
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!match) {
    headers["Content-Range"] = `bytes */${stat.size}`;
    raw.writeHead(416, headers);
    raw.end();
    return;
  }

  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : stat.size - 1;
  if (!match[1] && match[2]) {
    const suffixLength = Number(match[2]);
    start = Math.max(stat.size - suffixLength, 0);
    end = stat.size - 1;
  }

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= stat.size) {
    headers["Content-Range"] = `bytes */${stat.size}`;
    raw.writeHead(416, headers);
    raw.end();
    return;
  }

  end = Math.min(end, stat.size - 1);
  const chunkSize = end - start + 1;
  headers["Content-Length"] = String(chunkSize);
  headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  raw.writeHead(206, headers);
  fs.createReadStream(filePath, { start, end }).pipe(raw);
}

function getCorsHeaders(request: { headers: { origin?: string } }): Record<string, string> {
  const allowed = process.env.CORS_ORIGIN ?? "http://localhost:5173";
  const origin = request.headers.origin;
  const allowedSet = new Set(allowed === "*" ? ["*"] : allowed.split(",").map((s) => s.trim()));
  if (origin && (allowed === "*" || allowedSet.has(origin))) {
    return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true" };
  }
  return {};
}


// Workspace-scoped file routes — frontend uses workspaceId + relativePath, never absolute paths
export async function workspaceFileRoutes(fastify: FastifyInstance) {
  fastify.get("/api/workspaces/:workspaceId/fs/*", async (request, reply) => {
    try {
      const { workspaceId } = request.params as { workspaceId: string };
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const wildcard = (request.params as Record<string, string>)["*"] ?? "";
      const resolved = resolveWorkspacePath(workspaceId, wildcard);
      if (!resolved) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const filePath = resolved.absolute;
      const query = request.query as { type?: string };
      const type = query.type ?? "list";

      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        return reply.code(404).send({ error: "Not found" });
      }

      if (type === "read") {
        if (!stat.isFile()) {
          return reply.code(400).send({ error: "Not a file" });
        }
        const imageMime = getImageMime(filePath);
        if (imageMime) {
          if (stat.size > IMAGE_PREVIEW_MAX_BYTES) {
            return reply.code(413).send({ error: "Image too large (>10MB)" });
          }
          reply.hijack();
          streamFileToRaw(reply.raw, filePath, stat, imageMime, request.headers.range as string | null, getCorsHeaders(request));
          return;
        }
        const audioMime = getAudioMime(filePath);
        if (audioMime) {
          reply.hijack();
          streamFileToRaw(reply.raw, filePath, stat, audioMime, request.headers.range as string | null, getCorsHeaders(request));
          return;
        }
        const pdfMime = getPdfMime(filePath);
        if (pdfMime) {
          reply.hijack();
          streamFileToRaw(reply.raw, filePath, stat, pdfMime, request.headers.range as string | null, getCorsHeaders(request));
          return;
        }
        const officeMime = getOfficeMime(filePath);
        if (officeMime) {
          if (stat.size > OFFICE_PREVIEW_MAX_BYTES) {
            return reply.code(413).send({ error: "Office file too large for preview (>20MB)" });
          }
          reply.hijack();
          streamFileToRaw(reply.raw, filePath, stat, officeMime, request.headers.range as string | null, getCorsHeaders(request));
          return;
        }
        if (stat.size > TEXT_PREVIEW_MAX_BYTES) {
          return reply.code(413).send({ error: "File too large for preview (>256KB)" });
        }
        const content = fs.readFileSync(filePath, "utf-8");
        const language = getLanguage(filePath);
        return reply.send({ content, language, size: stat.size });
      }

      if (type === "download") {
        if (!stat.isFile()) {
          return reply.code(400).send({ error: "Not a file" });
        }
        const mime = getImageMime(filePath)
          ?? getAudioMime(filePath)
          ?? getPdfMime(filePath)
          ?? getOfficeMime(filePath)
          ?? "application/octet-stream";
        reply.hijack();
        streamFileToRaw(reply.raw, filePath, stat, mime, request.headers.range as string | null, getCorsHeaders(request), true);
        return;
      }

      if (type === "watch") {
        if (!stat.isFile()) {
          return reply.code(400).send({ error: "Not a file" });
        }

        reply.hijack();
        reply.raw.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          ...getCorsHeaders(request),
        });

        const send = (eventName: string, data: Record<string, unknown>) => {
          const json = JSON.stringify(data).replace(/\r/g, "\\r").replace(/\n/g, "\\n");
          const payload = `event: ${eventName}\ndata: ${json}\n\n`;
          try { reply.raw.write(payload); } catch { /* client disconnected */ }
        };

        send("connected", { relativePath: wildcard });

        let watcher: fs.FSWatcher | null = null;
        try {
          watcher = fs.watch(filePath, () => {
            try {
              const s = fs.statSync(filePath);
              send("change", { mtime: s.mtime.toISOString(), size: s.size });
            } catch {
              send("change", { mtime: new Date().toISOString(), size: 0 });
            }
          });
          watcher.on("error", () => {
            try { reply.raw.end(); } catch { /* ignore */ }
          });
        } catch {
          send("error", { message: "Failed to watch file" });
          reply.raw.end();
          return;
        }

        request.raw.on("close", () => {
          try { watcher?.close(); } catch { /* ignore */ }
        });

        return;
      }

      if (type === "search") {
        if (!stat.isDirectory()) {
          return reply.code(400).send({ error: "Not a directory" });
        }
        const searchQuery = ((request.query as { q?: string }).q ?? "").toLowerCase();
        if (!searchQuery) return reply.send({ results: [] });

        const MAX_RESULTS = 50;
        const MAX_DEPTH = 6;
        const results: Array<{ name: string; relativePath: string; isDir: boolean; refToken: string }> = [];

        function walkSearch(dir: string, depth: number) {
          if (results.length >= MAX_RESULTS || depth > MAX_DEPTH) return;
          let entries;
          try { entries = fs.readdirSync(dir, { encoding: "utf-8" }) as string[]; } catch { return; }
          for (const name of entries) {
            if (results.length >= MAX_RESULTS) break;
            if (IGNORED_NAMES.has(name) || IGNORED_SUFFIXES.some((s) => name.endsWith(s)) || (!SHOW_DOTFILES && name.startsWith("."))) continue;
            const fullPath = path.join(dir, name);
            const relPath = path.relative(filePath, fullPath);
            try {
              const st = fs.lstatSync(fullPath);
              if (st.isSymbolicLink()) continue; // skip symlinks to prevent traversal
              if (name.toLowerCase().includes(searchQuery) || relPath.toLowerCase().includes(searchQuery)) {
                results.push({ name, relativePath: relPath, isDir: st.isDirectory(), refToken: createRef(workspaceId, relPath) });
              }
              if (st.isDirectory()) {
                walkSearch(fullPath, depth + 1);
              }
            } catch {
              // skip inaccessible entries
            }
          }
        }

        walkSearch(filePath, 0);
        return reply.send({ results });
      }

      // type === "list"
      if (!stat.isDirectory()) {
        return reply.code(400).send({ error: "Not a directory" });
      }

      const names = fs.readdirSync(filePath);
      const entries = names
        .filter((name) => !IGNORED_NAMES.has(name) && !IGNORED_SUFFIXES.some((s) => name.endsWith(s)) && (SHOW_DOTFILES || !name.startsWith(".")))
        .map((name) => {
          const full = path.join(filePath, name);
          try {
            const s = fs.lstatSync(full);
            if (s.isSymbolicLink()) return null; // hide symlinks to prevent traversal
            return {
              name,
              isDir: s.isDirectory(),
              size: s.isFile() ? s.size : 0,
              modified: s.mtime.toISOString(),
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => {
          if (a!.isDir !== b!.isDir) return a!.isDir ? -1 : 1;
          return a!.name.localeCompare(b!.name);
        });

      return reply.send({ entries });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // DELETE /api/workspaces/:workspaceId/fs/* — delete a file or folder
  fastify.delete("/api/workspaces/:workspaceId/fs/*", async (request, reply) => {
    try {
      const { workspaceId } = request.params as { workspaceId: string };
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const wildcard = (request.params as Record<string, string>)["*"] ?? "";
      if (!wildcard) {
        return reply.code(400).send({ error: "Cannot delete workspace root" });
      }
      // Protect internal directories
      const firstSegment = wildcard.split("/")[0];
      if (firstSegment === ".pi" || firstSegment === ".assets") {
        return reply.code(403).send({ error: "Cannot delete protected directory" });
      }
      const resolved = resolveWorkspacePath(workspaceId, wildcard);
      if (!resolved) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const filePath = resolved.absolute;
      const stat = fs.statSync(filePath);
      if (stat.isDirectory()) {
        fs.rmSync(filePath, { recursive: true, force: true });
      } else {
        fs.unlinkSync(filePath);
        // Clean up manifest entry for root-level uploaded files
        if (!wildcard.includes("/")) {
          const workspacePath = getWorkspacePath(workspaceId);
          await removeManifestEntry(workspacePath, wildcard);
        }
      }
      return reply.send({ success: true });
    } catch (error: any) {
      if (error?.code === "ENOENT") {
        return reply.code(404).send({ error: "Not found" });
      }
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/workspaces/:workspaceId/file-refs — register a file reference token
  fastify.post("/api/workspaces/:workspaceId/file-refs", async (request, reply) => {
    try {
      const { workspaceId } = request.params as { workspaceId: string };
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const { relativePath } = request.body as { relativePath?: string };
      if (!relativePath || typeof relativePath !== "string") {
        return reply.code(400).send({ error: "relativePath is required" });
      }
      const cwd = resolveWorkspaceCwd(workspaceId);
      if (!cwd) {
        return reply.code(400).send({ error: "Invalid workspaceId" });
      }
      const resolved = resolveWorkspacePath(workspaceId, relativePath);
      if (!resolved) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const token = createRef(workspaceId, relativePath);
      return reply.send({ refToken: token });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
