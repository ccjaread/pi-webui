export function workspaceFileUrl(workspaceId: string, relativePath: string, type: string, extra?: Record<string, string>): string {
  const encoded = relativePath
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/fs/${encoded}`;
  const params = new URLSearchParams({ type, ...extra });
  return `${base}?${params}`;
}

export function getFileName(filePath: string): string {
  return filePath.replace(/\/+$/, "").split("/").pop() ?? filePath;
}

export function joinPath(parent: string, child: string): string {
  return parent ? `${parent.replace(/\/$/, "")}/${child}` : child;
}
