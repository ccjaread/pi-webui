import { homedir } from "os";
import { sep } from "path";

export interface PathMapping {
  virtual: string;
  real: string;
}

const VIRTUAL_WORKSPACE = "/mnt/workspace";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildPathMappings(cwd: string): PathMapping[] {
  if (!cwd) return [];
  return [{ virtual: VIRTUAL_WORKSPACE, real: cwd }];
}

export function virtualToReal(p: string, mappings: PathMapping[]): string {
  for (const { virtual: v, real: r } of mappings) {
    if (p === v) return r;
    if (p.startsWith(v + "/")) return r + p.slice(v.length);
  }
  return p;
}

export function realToVirtual(p: string, mappings: PathMapping[]): string {
  for (const { virtual: v, real: r } of mappings) {
    if (p === r) return v;
    if (p.startsWith(r + sep)) return v + p.slice(r.length);
  }
  return p;
}

export function sanitizeOutput(text: string, mappings: PathMapping[]): string {
  let result = text;

  for (const { virtual: v, real: r } of mappings) {
    const rWithSep = r + sep;
    if (result.includes(rWithSep)) {
      result = result.split(rWithSep).join(v + "/");
    }
    if (result.includes(r)) {
      const pattern = new RegExp(`${escapeRegex(r)}(?![\\w/\\-])`, "g");
      result = result.replace(pattern, v);
    }
  }

  const home = homedir();
  const homeWithSep = home + sep;
  if (result.includes(homeWithSep)) {
    result = result.split(homeWithSep).join("~/");
  }
  if (result.includes(home)) {
    const pattern = new RegExp(`${escapeRegex(home)}(?![\\w/\\-])`, "g");
    result = result.replace(pattern, "~");
  }

  return result;
}
