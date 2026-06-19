import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { unlink, readFile } from "node:fs/promises";
import { openSync, writeSync, closeSync, constants } from "node:fs";
import { createRequire } from "node:module";

const cjsRequire = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface OcrConfig {
  enabled: boolean;
  provider: "ocr_service" | "markitdown";
  fallbackToMarkitdown: boolean;
  maxConcurrency: number;
  service: {
    baseUrl: string;
    apiKey: string;
    model: string;
    prompt: string;
    timeout: number;
  };
}

const OCR_ALLOW_PRIVATE_URL = process.env.OCR_ALLOW_PRIVATE_URL === "true";

function validateOcrUrl(baseUrl: string): void {
  if (!baseUrl) return;
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error("OCR_SERVICE_URL must use http: or https: protocol");
  }
  if (OCR_ALLOW_PRIVATE_URL) return;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (
      host === "localhost" || host === "127.0.0.1" || host === "::1" ||
      host === "0.0.0.0" || host.startsWith("169.254.") || host.startsWith("10.") ||
      host.startsWith("192.168.") || host.startsWith("100.") ||
      host.endsWith(".internal") || host.endsWith(".local") ||
      host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
      host.startsWith("::ffff:") || host.includes("::")
    ) {
      throw new Error("OCR_SERVICE_URL points to internal/private address");
    }
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) {
      throw new Error("OCR_SERVICE_URL points to internal/private address");
    }
  } catch (e) {
    if (e instanceof Error && e.message.includes("internal/private")) throw e;
    throw new Error("OCR_SERVICE_URL is invalid");
  }
}

function loadConfig(): OcrConfig {
  const baseUrl = (process.env.OCR_SERVICE_URL ?? "").replace(/\/+$/, "");
  validateOcrUrl(baseUrl);
  return {
    enabled: parseBool(process.env.OCR_ENABLED, true),
    provider: (process.env.OCR_PROVIDER === "markitdown" ? "markitdown" : "ocr_service"),
    fallbackToMarkitdown: parseBool(process.env.OCR_FALLBACK_MARKITDOWN, true),
    maxConcurrency: clamp(parseInt(process.env.OCR_MAX_CONCURRENCY ?? "5", 10), 1, 10),
    service: {
      baseUrl,
      apiKey: process.env.OCR_API_KEY ?? "",
      model: process.env.OCR_MODEL ?? "glm-ocr",
      prompt: process.env.OCR_PROMPT ?? "解释图片内容并转换为markdown格式",
      timeout: parseInt(process.env.OCR_TIMEOUT ?? "120", 10) || 120,
    },
  };
}

function parseBool(val: string | undefined, def: boolean): boolean {
  if (val === undefined) return def;
  return val === "true" || val === "1";
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

let _config: OcrConfig | null = null;
function getConfig(): OcrConfig {
  if (!_config) _config = loadConfig();
  return _config;
}

/** Clear cached config (useful after env changes in tests). */
export function resetConfig(): void { _config = null; _semaphore = null; }

// ---------------------------------------------------------------------------
// File-type detection
// ---------------------------------------------------------------------------

const OFFICE_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tiff", ".tif"]);
const PDF_EXTENSION = ".pdf";

const MAGIC_BYTES: ReadonlyArray<readonly [readonly number[], string]> = [
  [[0x89, 0x50, 0x4e, 0x47], "image/png"],
  [[0xff, 0xd8, 0xff], "image/jpeg"],
  [[0x47, 0x49, 0x46], "image/gif"],
  [[0x42, 0x4d], "image/bmp"],
  [[0x49, 0x49, 0x2a, 0x00], "image/tiff"],
  [[0x4d, 0x4d, 0x00, 0x2a], "image/tiff"],
  [[0x25, 0x50, 0x44, 0x46], "application/pdf"],
  [[0x50, 0x4b, 0x03, 0x04], "application/zip"],
  [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], "application/ms CompoundFile"],
];

function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : "";
}

function detectMimeType(buffer: Buffer): string | null {
  for (const [magic, mime] of MAGIC_BYTES) {
    if (buffer.length >= magic.length && magic.every((b, i) => buffer[i] === b)) {
      return mime;
    }
  }
  return null;
}

function isBinaryContent(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 8192);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Markitdown (local Office conversion)
// ---------------------------------------------------------------------------

async function convertWithMarkitdown(buffer: Buffer, fileName: string): Promise<string> {
  const ext = getFileExtension(fileName);
  const inputPath = join(tmpdir(), `ocr-input-${randomUUID()}${ext}`);

  try {
    const fd = openSync(inputPath, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { writeSync(fd, buffer); } finally { closeSync(fd); }
    const { MarkItDown } = cjsRequire("markitdown-node");
    const md = new MarkItDown();
    const result = await md.convert(inputPath);
    return result.markdown_content ?? "";
  } finally {
    await unlink(inputPath).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Concurrency control
// ---------------------------------------------------------------------------

class Semaphore {
  private queue: (() => void)[] = [];
  private running = 0;
  constructor(private max: number) {}
  async acquire(): Promise<void> {
    if (this.running < this.max) { this.running++; return; }
    return new Promise<void>((resolve) => this.queue.push(resolve));
  }
  release(): void {
    this.running--;
    const next = this.queue.shift();
    if (next) { this.running++; next(); }
  }
}

let _semaphore: Semaphore | null = null;
function getSemaphore(): Semaphore {
  if (!_semaphore) _semaphore = new Semaphore(getConfig().maxConcurrency);
  return _semaphore;
}

// ---------------------------------------------------------------------------
// Remote OCR service (OpenAI Chat Completions compatible)
// ---------------------------------------------------------------------------

const EXT_MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
};

async function processWithOcrService(buffer: Buffer, fileName: string): Promise<string> {
  const cfg = getConfig();

  if (!cfg.enabled) {
    throw new Error(
      "OCR 功能已禁用。请在 .env 中设置 OCR_ENABLED=true 启用。\n" +
      "Office 文档 (.docx/.xlsx/.pptx) 无需 OCR 服务即可处理。",
    );
  }

  if (!cfg.service.baseUrl) {
    throw new Error(
      "未配置 OCR 服务地址。请在 .env 中设置 OCR_SERVICE_URL。\n" +
      "提示：Office 文档 (.docx/.xlsx/.pptx) 可直接处理，无需 OCR 服务。",
    );
  }

  const sem = getSemaphore();
  await sem.acquire();

  try {
    const detectedMime = detectMimeType(buffer);
    const ext = getFileExtension(fileName);

    let mimeType: string;
    if (detectedMime?.startsWith("image/")) {
      mimeType = detectedMime;
    } else if (detectedMime === "application/pdf") {
      mimeType = "application/pdf";
    } else {
      mimeType = EXT_MIME_MAP[ext] ?? "image/png";
    }

    const base64 = buffer.toString("base64");
    const dataUrl = `data:${mimeType};base64,${base64}`;

    const contentParts: { type: string; image_url?: { url: string }; text?: string }[] = [
      { type: "image_url", image_url: { url: dataUrl } },
    ];
    if (cfg.service.prompt) {
      contentParts.push({ type: "text", text: cfg.service.prompt });
    }

    const body: Record<string, unknown> = {
      model: cfg.service.model,
      messages: [{ role: "user", content: contentParts }],
    };

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.service.apiKey) {
      headers["Authorization"] = `Bearer ${cfg.service.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.service.timeout * 1000);

    try {
      const res = await fetch(`${cfg.service.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => "");
        throw new Error(`OCR 服务请求失败 (HTTP ${res.status}): ${errorText}`);
      }

      const result = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };

      const content = result?.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error("OCR 服务返回了空结果。");
      }
      return content;
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(
          `OCR 处理超时 (${cfg.service.timeout}秒)。文件可能过大或服务负载过高。`,
        );
      }
      if (err instanceof TypeError && err.message.includes("fetch")) {
        throw new Error(
          `无法连接 OCR 服务 (${cfg.service.baseUrl})。请检查 OCR_SERVICE_URL 是否正确，以及服务是否正在运行。\n` +
          `错误详情: ${err.message}`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    sem.release();
  }
}

// ---------------------------------------------------------------------------
// Progress callback for multi-page PDF processing
// ---------------------------------------------------------------------------

export interface OcrProgress {
  totalPages: number;
  currentPage: number;
}

export type OcrProgressCallback = (progress: OcrProgress) => void;

// ---------------------------------------------------------------------------
// Main dispatch
// ---------------------------------------------------------------------------

export async function processFileFromPath(
  filePath: string,
  onProgress?: OcrProgressCallback,
): Promise<string> {
  const buffer = await readFile(filePath);
  const fileName = basename(filePath);
  return processFile(buffer, fileName, onProgress);
}

export async function processFile(
  buffer: Buffer,
  fileName: string,
  onProgress?: OcrProgressCallback,
): Promise<string> {
  const detectedMime = detectMimeType(buffer);
  const ext = getFileExtension(fileName);

  // Images → OCR service
  if (detectedMime?.startsWith("image/")) {
    return handleOcrRequired(buffer, fileName);
  }

  // PDF → split to images, OCR page by page
  if (detectedMime === "application/pdf") {
    return handlePdf(buffer, fileName, onProgress);
  }

  // Office ZIP (docx/xlsx/pptx) → markitdown
  if (detectedMime === "application/zip" && OFFICE_EXTENSIONS.has(ext)) {
    return convertWithMarkitdown(buffer, fileName);
  }

  // Legacy MSO compound file (doc/xls/ppt) → markitdown
  if (detectedMime === "application/ms CompoundFile") {
    return convertWithMarkitdown(buffer, fileName);
  }

  // Plain text
  if (!isBinaryContent(buffer)) {
    return buffer.toString("utf-8");
  }

  // Extension fallback — Office → markitdown
  if (OFFICE_EXTENSIONS.has(ext)) {
    return convertWithMarkitdown(buffer, fileName);
  }

  // Extension fallback — image/PDF → OCR
  if (IMAGE_EXTENSIONS.has(ext) || ext === PDF_EXTENSION) {
    return handleOcrRequired(buffer, fileName);
  }

  // Last resort: try reading as text
  try {
    const text = buffer.toString("utf-8");
    if (text.length > 0 && !text.includes("\0")) {
      return text;
    }
  } catch {
    // fall through
  }

  throw new Error(`不支持的文件类型: ${fileName}`);
}

/** Handles files that require OCR (images). No fallback possible. */
async function handleOcrRequired(buffer: Buffer, fileName: string): Promise<string> {
  const cfg = getConfig();
  if (cfg.provider === "markitdown") {
    return convertWithMarkitdown(buffer, fileName);
  }
  return processWithOcrService(buffer, fileName);
}

/** Handles PDF — split into page images, OCR each page, concatenate results. */
async function handlePdf(
  buffer: Buffer,
  fileName: string,
  onProgress?: OcrProgressCallback,
): Promise<string> {
  const cfg = getConfig();

  if (cfg.provider === "markitdown") {
    return convertWithMarkitdown(buffer, fileName);
  }

  try {
    const { pdf } = await import("pdf-to-img");
    const doc = await pdf(buffer, { scale: 2 });

    const totalPages = doc.length;
    if (totalPages === 0) {
      throw new Error("PDF 解析结果为空（0页）");
    }

    const pages: string[] = [];
    let pageNum = 0;

    for await (const pageBuffer of doc) {
      pageNum++;
      onProgress?.({ totalPages, currentPage: pageNum });
      console.log(`[OCR] PDF 第 ${pageNum}/${totalPages} 页，开始 OCR 识别`);

      const pageMd = await processWithOcrService(
        Buffer.from(pageBuffer),
        `page_${pageNum}.png`,
      );
      pages.push(pageMd);
    }

    if (pages.length === 0) {
      throw new Error("PDF 所有页面 OCR 结果均为空");
    }

    console.log(`[OCR] PDF 共 ${pageNum} 页，全部识别完成`);
    return pages.join("\n\n---\n\n");
  } catch (splitError) {
    if (cfg.fallbackToMarkitdown) {
      console.warn(
        `[OCR] PDF 拆分图片失败，尝试 markitdown 回退:`,
        splitError instanceof Error ? splitError.message : String(splitError),
      );
      try {
        return await convertWithMarkitdown(buffer, fileName);
      } catch (mdError) {
        throw new Error(
          `PDF 处理失败：拆分图片和 markitdown 均无法处理此文件。\n` +
          `拆图错误: ${splitError instanceof Error ? splitError.message : String(splitError)}\n` +
          `Markitdown 错误: ${mdError instanceof Error ? mdError.message : String(mdError)}`,
        );
      }
    }
    throw splitError;
  }
}
