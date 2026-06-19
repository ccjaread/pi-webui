/**
 * Shared input validation utilities.
 */

const POLLUTION_RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const MAX_POLLUTION_CHECK_DEPTH = 32;

/**
 * Recursively check an object for prototype pollution keys.
 * Returns the first violation message, or null if clean.
 */
export function checkPollutionKeys(obj: unknown, path: string, depth = 0): string | null {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  if (depth > MAX_POLLUTION_CHECK_DEPTH) return `Nesting too deep at ${path}`;
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (POLLUTION_RESERVED.has(key)) return `Reserved key at ${path}${key}`;
    const val = (obj as Record<string, unknown>)[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const nested = checkPollutionKeys(val, `${path}${key}.`, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}
