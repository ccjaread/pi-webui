const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const TOKEN_KEY = "pi_auth_token";

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) return { Authorization: `Bearer ${token}` };
  return {};
}

export function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) };
  return fetch(input, { ...init, headers });
}

/** Append token query param for EventSource (which cannot set headers). */
export function sseUrl(path: string): string {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    const sep = path.includes("?") ? "&" : "?";
    return `${apiUrl(path)}${sep}token=${encodeURIComponent(token)}`;
  }
  return apiUrl(path);
}

export async function sendAgentCommand<T = unknown>(
  sessionId: string,
  command: Record<string, unknown>,
): Promise<T> {
  const res = await authedFetch(`${API_BASE}/api/agent/${encodeURIComponent(sessionId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const body = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    error?: string;
  };
  if (!res.ok || body.error) {
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return body.data as T;
}

// Workspace API helpers
import type { WorkspaceInfo, SessionInfo, McpServerConfig, McpServerWithStatus, McpToolInfo, UploadEntry } from "./types.js";

export async function fetchWorkspaces(): Promise<WorkspaceInfo[]> {
  const res = await authedFetch(apiUrl("/api/workspaces"));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { workspaces: WorkspaceInfo[] };
  return data.workspaces;
}

export async function fetchWorkspacesPaginated(options?: {
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ workspaces: WorkspaceInfo[]; total: number }> {
  const params = new URLSearchParams();
  if (options?.search) params.set("search", options.search);
  if (options?.limit !== undefined) params.set("limit", String(options.limit));
  if (options?.offset !== undefined) params.set("offset", String(options.offset));
  const qs = params.toString();
  const url = qs ? `/api/workspaces?${qs}` : "/api/workspaces";
  const res = await authedFetch(apiUrl(url));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<{ workspaces: WorkspaceInfo[]; total: number }>;
}

export async function fetchWorkspaceSessionsPaginated(
  workspaceId: string,
  options?: { limit?: number; offset?: number },
): Promise<{ sessions: SessionInfo[]; total: number }> {
  const params = new URLSearchParams();
  if (options?.limit !== undefined) params.set("limit", String(options.limit));
  if (options?.offset !== undefined) params.set("offset", String(options.offset));
  const qs = params.toString();
  const url = qs
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions?${qs}`
    : `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`;
  const res = await authedFetch(apiUrl(url));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<{ sessions: SessionInfo[]; total: number }>;
}

export async function createWorkspaceApi(displayName?: string): Promise<WorkspaceInfo> {
  const res = await authedFetch(apiUrl("/api/workspaces"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayName }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { workspace: WorkspaceInfo };
  return data.workspace;
}

export async function deleteWorkspaceApi(workspaceId: string): Promise<void> {
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}`), {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export async function updateWorkspaceApi(
  workspaceId: string,
  updates: { displayName?: string },
): Promise<WorkspaceInfo> {
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { workspace: WorkspaceInfo };
  return data.workspace;
}

// MCP API helpers
export async function fetchMcpServers(): Promise<McpServerWithStatus[]> {
  const res = await authedFetch(apiUrl("/api/mcp/servers"));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<McpServerWithStatus[]>;
}

export async function addMcpServer(config: McpServerConfig): Promise<{ success: boolean; config: McpServerConfig }> {
  const res = await authedFetch(apiUrl("/api/mcp/servers"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; config: McpServerConfig }>;
}

export async function updateMcpServer(
  name: string,
  updates: Partial<McpServerConfig>,
): Promise<{ success: boolean; config: McpServerConfig }> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; config: McpServerConfig }>;
}

export async function deleteMcpServer(name: string): Promise<void> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}`), {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export async function connectMcpServer(name: string): Promise<{ success: boolean; status: unknown }> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}/connect`), {
    method: "POST",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; status: unknown }>;
}

export async function disconnectMcpServer(name: string): Promise<void> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}/disconnect`), {
    method: "POST",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export async function authenticateMcpServer(name: string): Promise<{ success: boolean; authorizationUrl: string }> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}/auth`), {
    method: "POST",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; authorizationUrl: string }>;
}

export async function logoutMcpServer(name: string): Promise<void> {
  const res = await authedFetch(apiUrl(`/api/mcp/servers/${encodeURIComponent(name)}/logout`), {
    method: "POST",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
}

export async function testMcpConnection(
  config: Partial<McpServerConfig>,
): Promise<{ tools: McpToolInfo[]; error: string | null }> {
  const res = await authedFetch(apiUrl("/api/mcp/servers/test"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ tools: McpToolInfo[]; error: string | null }>;
}

// Upload API helpers
export async function uploadFileToWorkspace(
  workspaceId: string,
  file: File,
): Promise<{ jobId: string; fileName: string; status: string; mdPath: string }> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads`), {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Upload failed: HTTP ${res.status}`);
  }
  return res.json() as Promise<{ jobId: string; fileName: string; status: string; mdPath: string }>;
}

export async function getUploadStatus(workspaceId: string): Promise<{ uploads: UploadEntry[] }> {
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads/status`));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<{ uploads: UploadEntry[] }>;
}

export async function deleteUpload(workspaceId: string, fileName: string): Promise<void> {
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads/${encodeURIComponent(fileName)}`), {
    method: "DELETE",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Delete failed: HTTP ${res.status}`);
  }
}

export async function deleteWorkspaceFile(workspaceId: string, relativePath: string): Promise<void> {
  const encoded = relativePath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/fs/${encoded}`), {
    method: "DELETE",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Delete failed: HTTP ${res.status}`);
  }
}

export async function createFileRef(workspaceId: string, relativePath: string): Promise<string> {
  const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/file-refs`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ relativePath }),
  });
  if (!res.ok) throw new Error(`Create file ref failed: HTTP ${res.status}`);
  const data = (await res.json()) as { refToken: string };
  return data.refToken;
}

export async function checkFileStatus(
  workspaceId: string,
  fileName: string,
): Promise<{ status: string; mdPath?: string }> {
  const res = await authedFetch(
    apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads/check/${encodeURIComponent(fileName)}`),
  );
  if (!res.ok) throw new Error(`Check file status failed: HTTP ${res.status}`);
  return res.json() as Promise<{ status: string; mdPath?: string }>;
}

// Skill CRUD API helpers
export async function createSkillApi(params: {
  scope: "global" | "workspace";
  skillName: string;
  content: string;
  workspaceId?: string;
}): Promise<{ success: boolean; path: string }> {
  const res = await authedFetch(apiUrl("/api/skills/create"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; path: string }>;
}

export async function readSkillApi(params: {
  scope: "global" | "workspace";
  skillName: string;
  workspaceId?: string;
}): Promise<{ content: string; skillName: string }> {
  const qs = new URLSearchParams({ scope: params.scope, skillName: params.skillName });
  if (params.workspaceId) qs.set("workspaceId", params.workspaceId);
  const res = await authedFetch(apiUrl(`/api/skills/read?${qs}`));
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ content: string; skillName: string }>;
}

export async function updateSkillApi(params: {
  scope: "global" | "workspace";
  skillName: string;
  content: string;
  workspaceId?: string;
}): Promise<{ success: boolean }> {
  const res = await authedFetch(apiUrl("/api/skills/update"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<{ success: boolean }>;
}

export async function deleteSkillApi(params: {
  scope: "global" | "workspace";
  skillName: string;
  workspaceId?: string;
}): Promise<void> {
  const res = await authedFetch(apiUrl("/api/skills/delete"), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
}
