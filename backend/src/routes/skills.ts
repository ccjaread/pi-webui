import type { FastifyInstance } from "fastify";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, openSync, closeSync, constants } from "fs";
import { join, basename, sep } from "path";
import { homedir } from "os";
import { DefaultResourceLoader, getAgentDir, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { runNpx } from "../lib/npx.js";
import { resolveWorkspaceCwd, resolveWorkspacePath } from "../lib/workspace-manager.js";
import { buildPathMappings, sanitizeOutput } from "../lib/virtual-paths.js";
import { sanitizeEnv } from "../lib/sandbox/config.js";
import { checkWorkspaceAccess } from "../lib/check-access.js";
import { getGlobalStore } from "../lib/db/index.js";

// O_NOFOLLOW-protected write to prevent symlink TOCTOU races
function safeWriteFile(filePath: string, content: string): void {
  const fd = openSync(filePath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
}

const SKILL_NAME_RE = /^[a-z0-9-]+$/;
const MAX_SKILL_CONTENT_SIZE = 500 * 1024; // 500KB

const ANSI_RE = /\x1B\[[0-9;]*m/g;
const DEFAULT_LIMIT = 50;
const MIN_LIMIT = 1;
const MAX_LIMIT = 50;
const SEARCH_API_BASE = process.env.SKILLS_API_URL || "https://skills.sh";

// Validate SKILLS_API_URL at startup to prevent SSRF
if (process.env.SKILLS_API_URL) {
  try {
    const u = new URL(SEARCH_API_BASE);
    const host = u.hostname.toLowerCase();
    const blockedHosts = [
      "localhost", "127.0.0.1", "::1", "0.0.0.0", "[::1]",
    ];
    if (blockedHosts.includes(host) ||
        host.startsWith("169.254.") || host.startsWith("10.") ||
        host.startsWith("192.168.") || host.startsWith("100.") ||
        host.endsWith(".internal") || host.endsWith(".local") ||
        host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
        host.startsWith("::ffff:") || host.startsWith("[::ffff:") ||
        host === "::" || host.includes("::") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
        /^(2130706433|0x7f|0177|0[0-7]*\.)/.test(host)) {
      throw new Error(`SKILLS_API_URL points to internal/private address (${host})`);
    }
  } catch (e) {
    throw new Error(
      `[Skills] ${e instanceof Error ? e.message : "Invalid SKILLS_API_URL"}. ` +
      "Set SKILLS_API_URL to a public external URL.",
    );
  }
}

function parseLimit(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.floor(num)));
}

function formatInstalls(count?: number): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M installs`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K installs`;
  return `${count} install${count === 1 ? "" : "s"}`;
}

function parseSearchOutput(raw: string): Array<{ package: string; installs: string; url: string }> {
  const clean = raw.replace(ANSI_RE, "");
  const results: Array<{ package: string; installs: string; url: string }> = [];
  const lines = clean.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const pkgMatch = line.match(/^([\w.\-]+\/[\w.\-@:]+)\s+([\d.,]+[KMB]?\s+installs)$/);
    if (pkgMatch) {
      const urlLine = lines[i + 1]?.trim().replace(/^└\s*/, "");
      results.push({
        package: pkgMatch[1],
        installs: pkgMatch[2],
        url: urlLine?.startsWith("https://") ? urlLine : "",
      });
    }
  }
  return results;
}

function parseInstallCount(installs: string): number {
  const match = installs.match(/^([\d.]+)([KMB])?\s+installs?$/);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return 0;
  const multiplier = match[2] === "B" ? 1_000_000_000 : match[2] === "M" ? 1_000_000 : match[2] === "K" ? 1_000 : 1;
  return value * multiplier;
}

interface SkillsApiSkill {
  id?: string;
  name?: string;
  source?: string;
  installs?: number;
}

interface SkillsApiResponse {
  skills?: SkillsApiSkill[];
}

async function searchSkillsApi(query: string, limit: number): Promise<Array<{ package: string; installs: string; url: string }>> {
  const url = `${SEARCH_API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=${limit}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`skills.sh search failed: HTTP ${res.status}`);

  const data = (await res.json()) as SkillsApiResponse;
  return (data.skills ?? [])
    .map((skill) => {
      const name = skill.name?.trim();
      const source = skill.source?.trim();
      const slug = skill.id?.trim();
      if (!name || (!source && !slug)) return null;

      const pkg = `${source || slug}@${name}`;
      return {
        package: pkg,
        installs: formatInstalls(skill.installs),
        url: slug ? `${SEARCH_API_BASE}/${slug}` : "",
      };
    })
    .filter((skill): skill is { package: string; installs: string; url: string } => skill !== null)
    .sort((a, b) => parseInstallCount(b.installs) - parseInstallCount(a.installs));
}

function isWithinWorkspace(workspaceRoot: string, targetPath: string): boolean {
  try {
    const realTarget = realpathSync(targetPath);
    const realRoot = realpathSync(workspaceRoot);
    return realTarget === realRoot || realTarget.startsWith(realRoot + sep);
  } catch {
    return false;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function syncFrontmatterName(content: string, name: string): string {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n?)/);
  if (!fmMatch) {
    return `---\nname: ${name}\n---\n\n${content}`;
  }
  const fmBlock = fmMatch[1];
  if (/^name\s*:/m.test(fmBlock)) {
    const newFmBlock = fmBlock.replace(/^(\s*name\s*:\s*).*$/m, `$1${name}`);
    return content.replace(fmMatch[0], `---\n${newFmBlock}\n---${fmMatch[2]}`);
  }
  return content.replace(/^---\r?\n/, `---\nname: ${name}\n`);
}

function validateSkillName(name: unknown): string | null {
  if (typeof name !== "string" || !name.trim()) return "skillName is required";
  if (!SKILL_NAME_RE.test(name.trim())) return "skillName must match ^[a-z0-9-]+$";
  return null;
}

function resolveSkillsDir(scope: string, workspaceId?: string): string | null {
  if (scope === "global") return join(getAgentDir(), "skills");
  if (scope === "workspace" && workspaceId) {
    const cwd = resolveWorkspaceCwd(workspaceId);
    return cwd ? join(cwd, ".pi", "skills") : null;
  }
  return null;
}

export async function skillsRoutes(fastify: FastifyInstance) {
  // POST /api/skills/create — create a new SKILL.md file
  fastify.post("/api/skills/create", async (request, reply) => {
    try {
      const { scope, skillName, content, workspaceId } = request.body as {
        scope: string;
        skillName: string;
        content: string;
        workspaceId?: string;
      };
      const nameErr = validateSkillName(skillName);
      if (nameErr) return reply.code(400).send({ error: nameErr });
      if (!content?.trim()) return reply.code(400).send({ error: "content is required" });
      if (typeof content === "string" && Buffer.byteLength(content, "utf-8") > MAX_SKILL_CONTENT_SIZE) {
        return reply.code(413).send({ error: `Skill content exceeds ${MAX_SKILL_CONTENT_SIZE / 1024}KB limit` });
      }

      if (scope === "workspace" && workspaceId && !await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const dir = resolveSkillsDir(scope, workspaceId);
      if (!dir) return reply.code(400).send({ error: "Invalid scope or workspaceId" });

      const skillDir = join(dir, skillName.trim());
      const workspaceRoot = scope === "workspace" && workspaceId ? resolveWorkspaceCwd(workspaceId) : null;

      // Validate no symlink at skillDir path before mkdir
      if (isSymlink(skillDir)) {
        return reply.code(403).send({ error: "Path validation failed" });
      }
      if (existsSync(skillDir)) {
        return reply.code(409).send({ error: `Skill "${skillName}" already exists` });
      }

      mkdirSync(skillDir, { recursive: true });

      // Post-creation validation: verify the created directory is within bounds
      // This catches TOCTOU races where a symlink was placed between the check and mkdir
      if (workspaceRoot && !isWithinWorkspace(workspaceRoot, skillDir)) {
        try { rmSync(skillDir, { recursive: true }); } catch { /* best effort */ }
        return reply.code(403).send({ error: "Path validation failed" });
      }

      safeWriteFile(join(skillDir, "SKILL.md"), syncFrontmatterName(content, skillName.trim()));
      return reply.send({ success: true });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/skills/read — read full SKILL.md content
  fastify.get("/api/skills/read", async (request, reply) => {
    try {
      const { scope, skillName, workspaceId } = request.query as {
        scope: string;
        skillName: string;
        workspaceId?: string;
      };
      const nameErr = validateSkillName(skillName);
      if (nameErr) return reply.code(400).send({ error: nameErr });

      if (scope === "workspace" && workspaceId && !await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const dir = resolveSkillsDir(scope, workspaceId);
      if (!dir) return reply.code(400).send({ error: "Invalid scope or workspaceId" });

      const filePath = join(dir, skillName.trim(), "SKILL.md");
      if (!existsSync(filePath)) return reply.code(404).send({ error: "Skill not found" });

      const content = readFileSync(filePath, "utf8");
      return reply.send({ content, skillName: skillName.trim() });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // PUT /api/skills/update — overwrite full SKILL.md content
  fastify.put("/api/skills/update", async (request, reply) => {
    try {
      const { scope, skillName, content, workspaceId } = request.body as {
        scope: string;
        skillName: string;
        content: string;
        workspaceId?: string;
      };
      const nameErr = validateSkillName(skillName);
      if (nameErr) return reply.code(400).send({ error: nameErr });
      if (typeof content === "string" && Buffer.byteLength(content, "utf-8") > MAX_SKILL_CONTENT_SIZE) {
        return reply.code(413).send({ error: `Skill content exceeds ${MAX_SKILL_CONTENT_SIZE / 1024}KB limit` });
      }

      if (scope === "workspace" && workspaceId && !await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const dir = resolveSkillsDir(scope, workspaceId);
      if (!dir) return reply.code(400).send({ error: "Invalid scope or workspaceId" });

      const filePath = join(dir, skillName.trim(), "SKILL.md");
      if (!existsSync(filePath)) return reply.code(404).send({ error: "Skill not found" });

      const workspaceRoot = scope === "workspace" && workspaceId ? resolveWorkspaceCwd(workspaceId) : null;
      if (workspaceRoot && !isWithinWorkspace(workspaceRoot, filePath)) {
        return reply.code(403).send({ error: "Path validation failed" });
      }

      safeWriteFile(filePath, syncFrontmatterName(content, skillName.trim()));
      return reply.send({ success: true });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // DELETE /api/skills/delete — remove skill directory
  fastify.delete("/api/skills/delete", async (request, reply) => {
    try {
      const { scope, skillName, workspaceId } = request.body as {
        scope: string;
        skillName: string;
        workspaceId?: string;
      };
      const nameErr = validateSkillName(skillName);
      if (nameErr) return reply.code(400).send({ error: nameErr });

      if (scope === "workspace" && workspaceId && !await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const dir = resolveSkillsDir(scope, workspaceId);
      if (!dir) return reply.code(400).send({ error: "Invalid scope or workspaceId" });

      const skillDir = join(dir, skillName.trim());
      if (!existsSync(skillDir)) return reply.code(404).send({ error: "Skill not found" });

      const workspaceRoot = scope === "workspace" && workspaceId ? resolveWorkspaceCwd(workspaceId) : null;
      if (workspaceRoot) {
        if (isSymlink(skillDir) || !isWithinWorkspace(workspaceRoot, skillDir)) {
          return reply.code(403).send({ error: "Path validation failed" });
        }
      }

      if (!existsSync(join(skillDir, "SKILL.md"))) {
        return reply.code(400).send({ error: "Not a valid skill directory" });
      }

      rmSync(skillDir, { recursive: true, force: true });
      return reply.send({ success: true });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
  // GET /api/skills/paths — return dynamic install paths
  fastify.get("/api/skills/paths", async (request, reply) => {
    const { workspaceId } = request.query as { workspaceId?: string };
    const cwd = workspaceId ? resolveWorkspaceCwd(workspaceId) : undefined;
    const mappings = cwd ? buildPathMappings(cwd) : [];
    const globalPath = sanitizeOutput(join(getAgentDir(), "skills"), mappings);
    let workspacePath: string | null = null;
    if (cwd) workspacePath = sanitizeOutput(join(cwd, ".pi", "skills"), mappings);
    return reply.send({ global: globalPath + "/", workspace: workspacePath ? workspacePath + "/" : null });
  });

  // GET /api/skills/global — list global (user-scope) skills from agentDir/skills/
  fastify.get("/api/skills/global", async (_request, reply) => {
    try {
      const agentDir = getAgentDir();
      const loader = new DefaultResourceLoader({ cwd: agentDir, agentDir });
      await loader.reload();
      const { skills } = loader.getSkills();
      const filtered = skills.filter(
        (s: { sourceInfo?: { scope?: string; source?: string } }) =>
          s.sourceInfo?.scope === "user" || s.sourceInfo?.source === "user",
      );
      return reply.send({ skills: filtered });
    } catch (e) {
      _request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // PATCH /api/skills/global — toggle disable-model-invocation on a global skill
  fastify.patch("/api/skills/global", async (request, reply) => {
    try {
      const { skillName, disableModelInvocation } = request.body as {
        skillName: string;
        disableModelInvocation: boolean;
      };
      if (!skillName) return reply.code(400).send({ error: "skillName required" });
      const nameErr = validateSkillName(skillName);
      if (nameErr) return reply.code(400).send({ error: nameErr });

      const agentDir = getAgentDir();
      const skillsDir = join(agentDir, "skills");
      if (!existsSync(skillsDir)) {
        return reply.code(404).send({ error: "Global skills directory not found" });
      }

      // Find the SKILL.md matching the skill name
      const entries = readdirSync(skillsDir);
      let found = false;
      for (const entry of entries) {
        const entryPath = join(skillsDir, entry);
        if (!statSync(entryPath).isDirectory()) continue;
        const mdPath = join(entryPath, "SKILL.md");
        if (!existsSync(mdPath)) continue;

        const content = readFileSync(mdPath, "utf8");
        const { frontmatter } = parseFrontmatter<Record<string, unknown>>(content);
        if (frontmatter.name !== skillName && entry !== skillName) continue;

        // Found matching skill — update disable-model-invocation
        const key = "disable-model-invocation";
        const alreadySet = Boolean(frontmatter[key]);
        let updated = content;
        if (disableModelInvocation && !alreadySet) {
          updated = content.replace(/^---\r?\n/, `---\n${key}: true\n`);
          if (updated === content) updated = `---\n${key}: true\n---\n${content}`;
        } else if (!disableModelInvocation && alreadySet) {
          updated = content.replace(new RegExp(`^${key}\\s*:.*\\r?\\n`, "m"), "");
        }
        safeWriteFile(mdPath, updated);
        found = true;
        break;
      }

      if (!found) {
        return reply.code(404).send({ error: `Skill "${skillName}" not found in global skills` });
      }
      return reply.send({ success: true });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/skills?workspaceId=<id>
  fastify.get("/api/skills", async (request, reply) => {
    const { workspaceId } = request.query as { workspaceId?: string };
    if (!workspaceId) return reply.code(400).send({ error: "workspaceId required" });
    if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const cwd = resolveWorkspaceCwd(workspaceId);
    if (!cwd) return reply.code(400).send({ error: "Invalid workspaceId" });

    try {
      const loader = new DefaultResourceLoader({ cwd, agentDir: getAgentDir() });
      await loader.reload();
      const { skills, diagnostics } = loader.getSkills();
      return reply.send({ skills, diagnostics });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // PATCH /api/skills — toggle disable-model-invocation on a SKILL.md file
  fastify.patch("/api/skills", async (request, reply) => {
    try {
      const { workspaceId, relativePath, disableModelInvocation } = request.body as { workspaceId: string; relativePath: string; disableModelInvocation: boolean };
      if (!workspaceId || !relativePath) return reply.code(400).send({ error: "workspaceId and relativePath required" });
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const resolved = resolveWorkspacePath(workspaceId, relativePath);
      if (!resolved || !existsSync(resolved.absolute)) return reply.code(404).send({ error: "file not found" });
      if (basename(resolved.absolute) !== "SKILL.md") {
        return reply.code(400).send({ error: "Only SKILL.md files can be modified through this endpoint" });
      }
      const filePath = resolved.absolute;

      const content = readFileSync(filePath, "utf8");
      const key = "disable-model-invocation";

      const { frontmatter } = parseFrontmatter<Record<string, unknown>>(content);
      const alreadySet = Boolean(frontmatter[key]);

      let updated = content;
      if (disableModelInvocation && !alreadySet) {
        updated = content.replace(/^---\r?\n/, `---\n${key}: true\n`);
        if (updated === content) updated = `---\n${key}: true\n---\n${content}`;
      } else if (!disableModelInvocation && alreadySet) {
        updated = content.replace(new RegExp(`^${key}\\s*:.*\\r?\\n`, "m"), "");
      }

      safeWriteFile(filePath, updated);
      return reply.send({ success: true });
    } catch (e) {
      request.log.error(e);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/skills/search
  fastify.post("/api/skills/search", async (request, reply) => {
    try {
      const { query, limit: rawLimit } = request.body as { query?: string; limit?: unknown };
      if (!query?.trim()) return reply.code(400).send({ error: "query required" });
      const limit = parseLimit(rawLimit);

      try {
        const results = await searchSkillsApi(query.trim(), limit);
        return reply.send({ results });
      } catch {
        const { stdout, stderr } = await runNpx(["skills", "find", query.trim()], {
          timeout: 20000,
          env: { ...sanitizeEnv(process.env as Record<string, string>), FORCE_COLOR: "0" },
        });

        const results = parseSearchOutput(stdout + stderr).slice(0, limit);
        return reply.send({ results });
      }
    } catch (e: unknown) {
      const err = e as { stdout?: string; stderr?: string; message?: string };
      const raw = (err.stdout ?? "") + (err.stderr ?? "");
      const results = raw ? parseSearchOutput(raw) : [];
      if (results.length > 0) return reply.send({ results });
      const rawMsg = err.message ?? String(e);
      const safeMsg = rawMsg.replace(/\/[^\s]+/g, "[path]").replace(/https?:\/\/[^\s]+/g, "[url]");
      return reply.code(500).send({ error: safeMsg });
    }
  });

  // POST /api/skills/install
  fastify.post("/api/skills/install", async (request, reply) => {
    try {
      const { package: pkg } = request.body as { package?: string };
      if (!pkg?.trim()) return reply.code(400).send({ error: "package required" });

      // 解析 skill name from package string "owner/repo@skill-name"
      const atIdx = pkg.indexOf("@");
      const skillName = atIdx > -1 ? pkg.slice(atIdx + 1) : pkg.split("/").pop()!;

      // 检查是否已安装到目标目录
      const agentDir = getAgentDir();
      const targetSkillsDir = join(agentDir, "skills");
      const targetDir = join(targetSkillsDir, skillName);
      if (existsSync(targetDir)) {
        return reply.code(409).send({ error: `Skill "${skillName}" already exists` });
      }

      const args = ["skills", "add", pkg.trim(), "-y", "--agent", "pi", "-g"];
      console.log(`[skills/install] running: npx ${args.join(" ")}`);

      const env: Record<string, string> = {
        ...sanitizeEnv(process.env as Record<string, string>),
        FORCE_COLOR: "0",
      };
      const proxy = process.env.SKILLS_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
      if (proxy) {
        env.HTTPS_PROXY = proxy;
        env.HTTP_PROXY = proxy;
      }

      const { stdout, stderr } = await runNpx(args, { timeout: 120000, env });
      const output = (stdout + stderr).replace(ANSI_RE, "");
      const success = /Installation complete|Installed \d+ skill/.test(output);
      if (!success) {
        const safeOutput = output.replace(/\/[^\s]+/g, "[path]").replace(/https?:\/\/[^\s]+/g, "[url]");
        return reply.code(500).send({ error: safeOutput.slice(-500) || "Install failed" });
      }

      // npx skills add 安装到 ~/.pi/agent/skills/<name>
      // 拷贝到 ~/.pi-webui/agent/skills/<name>（即 getAgentDir()/skills/）
      const home = homedir();
      const npxSkillDir = join(home, ".pi", "agent", "skills", skillName);

      if (existsSync(npxSkillDir)) {
        mkdirSync(targetSkillsDir, { recursive: true });
        cpSync(npxSkillDir, targetDir, { recursive: true });
        try { rmSync(npxSkillDir, { recursive: true, force: true }); } catch { /* best effort */ }
      } else if (!existsSync(targetDir)) {
        return reply.code(500).send({ error: "Skill was installed by npx but could not be located for copy" });
      }

      return reply.send({ success: true, skillName });
    } catch (e: unknown) {
      const err = e as { stdout?: string; stderr?: string; message?: string };
      const output = ((err.stdout ?? "") + (err.stderr ?? "")).replace(ANSI_RE, "");
      const safeOutput = output.replace(/\/[^\s]+/g, "[path]").replace(/https?:\/\/[^\s]+/g, "[url]");
      const rawMsg = err.message ? err.message.replace(/\/[^\s]+/g, "[path]").replace(/https?:\/\/[^\s]+/g, "[url]") : String(e);
      return reply.code(500).send({ error: safeOutput || rawMsg });
    }
  });

  // GET /api/skills/proxy — 获取代理配置
  fastify.get("/api/skills/proxy", async (_request, reply) => {
    const proxy = process.env.SKILLS_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || "";
    return reply.send({ proxy });
  });

  // PUT /api/skills/proxy — 设置代理配置
  fastify.put("/api/skills/proxy", async (request, reply) => {
    const { proxy } = request.body as { proxy?: string };
    process.env.SKILLS_PROXY = proxy || "";
    return reply.send({ success: true });
  });

}
