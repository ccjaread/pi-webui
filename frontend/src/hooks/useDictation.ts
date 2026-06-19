import { useCallback, useRef, useState } from "react";
import { apiUrl, authedFetch } from "../lib/api-client.js";

type DictationStatus = "idle" | "recording" | "uploading" | "failed";

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
];

const MAX_DURATION_MS = 60_000;
const MIN_DURATION_MS = 200;

function pickMimeType(): string | null {
  for (const type of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return null;
}

function extensionForMime(mime: string): string {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4")) return "m4a";
  return "webm";
}

export function useDictation() {
  const [status, setStatus] = useState<DictationStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef(0);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanup = useCallback(() => {
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        /* already stopped */
      }
    }
    mediaRecorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    chunksRef.current = [];
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    setStatus("idle");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch (err: unknown) {
      if (err instanceof DOMException) {
        if (err.name === "NotAllowedError") {
          setError("Microphone permission denied");
        } else if (err.name === "NotFoundError") {
          setError("No microphone found");
        } else {
          setError(err.message);
        }
      } else {
        setError("Failed to access microphone");
      }
      setStatus("failed");
      return;
    }

    const mimeType = pickMimeType();
    if (!mimeType) {
      setError("Browser does not support audio recording");
      setStatus("failed");
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    streamRef.current = stream;
    const recorder = new MediaRecorder(stream, { mimeType });
    mediaRecorderRef.current = recorder;
    chunksRef.current = [];
    startTimeRef.current = Date.now();

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };

    recorder.start(100);
    setStatus("recording");

    // Auto-stop after max duration
    maxTimerRef.current = setTimeout(() => {
      if (mediaRecorderRef.current?.state === "recording") {
        mediaRecorderRef.current.stop();
      }
    }, MAX_DURATION_MS);
  }, []);

  const stopRecording = useCallback((): Promise<string> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state !== "recording") {
        cleanup();
        setStatus("idle");
        resolve("");
        return;
      }

      const elapsed = Date.now() - startTimeRef.current;
      if (elapsed < MIN_DURATION_MS) {
        cleanup();
        setStatus("idle");
        resolve("");
        return;
      }

      if (maxTimerRef.current) {
        clearTimeout(maxTimerRef.current);
        maxTimerRef.current = null;
      }

      setStatus("uploading");

      recorder.onstop = async () => {
        const chunks = chunksRef.current;
        const mime = recorder.mimeType;
        cleanup();

        if (chunks.length === 0) {
          setStatus("idle");
          resolve("");
          return;
        }

        const blob = new Blob(chunks, { type: mime });
        const ext = extensionForMime(mime);
        const filename = `audio.${ext}`;

        try {
          const formData = new FormData();
          formData.append("audio", blob, filename);

          const res = await authedFetch(apiUrl("/api/voice/transcribe"), {
            method: "POST",
            body: formData,
          });

          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(
              (body as { error?: string }).error ?? `HTTP ${res.status}`,
            );
          }

          const data = (await res.json()) as { text?: string };
          setStatus("idle");
          setError(null);
          resolve(data.text ?? "");
        } catch (err: unknown) {
          const msg =
            err instanceof Error ? err.message : "Transcription failed";
          setError(msg);
          setStatus("failed");
          resolve("");
        }
      };

      recorder.stop();
    });
  }, [cleanup]);

  const cancelRecording = useCallback(() => {
    cleanup();
    setStatus("idle");
    setError(null);
  }, [cleanup]);

  return {
    status,
    isRecording: status === "recording",
    isProcessing: status === "uploading",
    error,
    startRecording,
    stopRecording,
    cancelRecording,
  } as const;
}
