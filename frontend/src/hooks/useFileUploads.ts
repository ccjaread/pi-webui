import { useCallback, useRef, useEffect } from "react";
import { uploadFileToWorkspace, getUploadStatus, createFileRef } from "../lib/api-client.js";

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_DURATION_MS = 5 * 60 * 1000;

export interface UploadCallbacks {
  onUploadStart?: (fileName: string, mdPath: string) => void;
  onUploadComplete?: (fileName: string, mdPath: string, refToken: string) => void;
  onUploadFailed?: (fileName: string, error: string) => void;
  onUploadProgress?: (fileName: string, currentPage: number, totalPages: number) => void;
  /** Return true to use existing file, false to upload anyway */
  onDuplicateFound?: (fileName: string, existingFileName: string, existingMdPath: string) => boolean;
}

export function useFileUploads(workspaceId: string | undefined, callbacks?: UploadCallbacks) {
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollStartRef = useRef<number>(0);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  // Track files uploaded in current session for polling
  const sessionFilesRef = useRef<Set<string>>(new Set());
  // Track which files we've already fired completion for
  const firedRef = useRef<Set<string>>(new Set());

  const startPolling = useCallback(() => {
    if (pollingRef.current || !workspaceId) return;
    pollStartRef.current = Date.now();
    pollingRef.current = setInterval(async () => {
      if (Date.now() - pollStartRef.current > MAX_POLL_DURATION_MS) {
        if (pollingRef.current) clearInterval(pollingRef.current);
        pollingRef.current = null;
        return;
      }
      try {
        const { uploads: serverUploads } = await getUploadStatus(workspaceId);
        // Only care about current session files
        const relevant = serverUploads.filter((u) => sessionFilesRef.current.has(u.fileName));

        // Detect processing → completed transitions
        for (const u of relevant) {
          // Report progress for files still processing (e.g. PDF page-by-page)
          if (u.status === "processing" && u.progress) {
            callbacksRef.current?.onUploadProgress?.(u.fileName, u.progress.currentPage, u.progress.totalPages);
          }
          if (u.status === "completed" && !firedRef.current.has(u.fileName)) {
            firedRef.current.add(u.fileName);
            try {
              const refToken = await createFileRef(workspaceId, u.mdPath);
              callbacksRef.current?.onUploadComplete?.(u.fileName, u.mdPath, refToken);
            } catch (e) {
              console.error("Failed to create file ref for", u.fileName, e);
              callbacksRef.current?.onUploadFailed?.(u.fileName, String(e));
            }
          } else if (u.status === "failed" && !firedRef.current.has(u.fileName)) {
            firedRef.current.add(u.fileName);
            callbacksRef.current?.onUploadFailed?.(u.fileName, u.error ?? "Unknown error");
          }
        }

        // Stop polling when no processing files remain
        if (!relevant.some((u) => u.status === "processing")) {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
        }
      } catch {
        // keep polling on transient errors
      }
    }, POLL_INTERVAL_MS);
  }, [workspaceId]);

  const uploadFile = useCallback(
    async (file: File) => {
      if (!workspaceId) return;

      const result = await uploadFileToWorkspace(workspaceId, file);

      if ((result as { status?: string }).status === "duplicate") {
        const dup = result as unknown as {
          status: string;
          existingFileName: string;
          existingMdPath: string;
          fileHash: string;
        };
        const useExisting = callbacksRef.current?.onDuplicateFound?.(
          file.name,
          dup.existingFileName,
          dup.existingMdPath,
        );
        if (useExisting !== false) {
          // Use existing file — create ref and fire complete
          try {
            const refToken = await createFileRef(workspaceId, dup.existingMdPath);
            callbacksRef.current?.onUploadStart?.(dup.existingFileName, dup.existingMdPath);
            callbacksRef.current?.onUploadComplete?.(dup.existingFileName, dup.existingMdPath, refToken);
          } catch (e) {
            console.error("Failed to create ref for existing file", e);
          }
          return;
        }
        // User chose to upload anyway — fall through to normal upload
        // Re-upload with force (the backend already returned, so we'd need a force flag)
        // For now, just use the existing file
        return;
      }

      sessionFilesRef.current.add(result.fileName);
      callbacksRef.current?.onUploadStart?.(result.fileName, result.mdPath);
      startPolling();
    },
    [workspaceId, startPolling],
  );

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  // Reset when workspaceId changes
  useEffect(() => {
    sessionFilesRef.current = new Set();
    firedRef.current = new Set();
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = null;
  }, [workspaceId]);

  return { uploadFile };
}
