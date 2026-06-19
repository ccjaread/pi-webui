import { spawn } from "child_process";
import { tmpdir } from "os";
import { join } from "path";
import { readFile, unlink } from "fs/promises";
import { openSync, writeSync, closeSync, constants } from "fs";
import { randomUUID } from "crypto";

const ASR_SERVICE_URL = process.env.ASR_SERVICE_URL;
const ASR_ALLOW_PRIVATE_URL = process.env.ASR_ALLOW_PRIVATE_URL === "true";

// SSRF validation for ASR_SERVICE_URL
if (ASR_SERVICE_URL) {
  try {
    const u = new URL(ASR_SERVICE_URL);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error("must use http: or https: protocol");
    }
    if (!ASR_ALLOW_PRIVATE_URL) {
      const host = u.hostname.toLowerCase();
      if (
        host === "localhost" || host === "127.0.0.1" || host === "::1" ||
        host === "0.0.0.0" ||
        host.startsWith("169.254.") || host.startsWith("10.") ||
        host.startsWith("192.168.") || host.startsWith("100.") ||
        host.endsWith(".internal") || host.endsWith(".local") ||
        host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        throw new Error(`points to internal/private address (${host})`);
      }
    }
  } catch (e) {
    throw new Error(
      `[ASR] ASR_SERVICE_URL is invalid or unsafe: ${e instanceof Error ? e.message : e}\n` +
      "[ASR] Must be an http(s) URL pointing to a non-internal address.",
    );
  }
}
const ASR_MODEL = process.env.ASR_MODEL;
const ASR_API_KEY = process.env.ASR_API_KEY ?? "";
const ASR_REQUEST_TIMEOUT_MS = 30_000;
const MIN_RECORDING_DURATION_MS = 200;

const PASSTHROUGH_MIME_TYPES = new Set([
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/flac",
  "audio/x-flac",
]);

const MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/flac": "flac",
};

function inferExtension(mimeType: string): string {
  return MIME_TO_EXT[mimeType] ?? "bin";
}

async function convertToWav(
  inputBuffer: Buffer,
  mimeType: string,
): Promise<Buffer> {
  const ext = inferExtension(mimeType);
  const tmpBase = join(
    tmpdir(),
    `asr-${randomUUID()}`,
  );
  const inputPath = `${tmpBase}.${ext}`;
  const outputPath = `${tmpBase}.wav`;

  try {
    const fd = openSync(inputPath, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { writeSync(fd, inputBuffer); } finally { closeSync(fd); }

    await new Promise<void>((resolve, reject) => {
      const proc = spawn("ffmpeg", [
        "-y",
        "-i",
        inputPath,
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        "-f",
        "wav",
        outputPath,
      ]);
      const stderrChunks: Buffer[] = [];
      proc.stderr.on("data", (d: Buffer) => stderrChunks.push(d));
      proc.on("error", reject);
      proc.on("close", (code) => {
        if (code !== 0) {
          const msg = Buffer.concat(stderrChunks).toString("utf8");
          reject(new Error(`ffmpeg exited ${code}: ${msg}`));
        } else {
          resolve();
        }
      });
    });

    return await readFile(outputPath);
  } finally {
    await unlink(inputPath).catch(() => {});
    await unlink(outputPath).catch(() => {});
  }
}

export async function transcribe(
  audioBuffer: Buffer,
  mimeType: string,
): Promise<string> {
  if (!ASR_SERVICE_URL) {
    throw new Error("ASR_SERVICE_URL is not configured");
  }

  let finalBuffer = audioBuffer;
  let finalMime = mimeType;

  if (!PASSTHROUGH_MIME_TYPES.has(mimeType)) {
    finalBuffer = await convertToWav(audioBuffer, mimeType);
    finalMime = "audio/wav";
  }

  const base64 = finalBuffer.toString("base64");
  const dataUrl = `data:${finalMime};base64,${base64}`;

  const body: Record<string, unknown> = {
    messages: [
      {
        role: "user",
        content: [
          { type: "audio_url", audio_url: { url: dataUrl } },
        ],
      },
    ],
  };
  if (ASR_MODEL) body.model = ASR_MODEL;

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    ASR_REQUEST_TIMEOUT_MS,
  );

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (ASR_API_KEY) {
      headers["Authorization"] = `Bearer ${ASR_API_KEY}`;
    }

    const res = await fetch(`${ASR_SERVICE_URL}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`ASR service returned ${res.status}: ${text}`);
    }

    const result = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };

    let text = result?.choices?.[0]?.message?.content ?? "";
    // Extract text after <asr_text> delimiter (no closing tag)
    const asrIdx = text.indexOf("<asr_text>");
    if (asrIdx !== -1) text = text.slice(asrIdx + "<asr_text>".length);
    return text.trim();
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("ASR request timed out");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
