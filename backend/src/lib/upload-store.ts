import { randomUUID } from "node:crypto";

export interface UploadJob {
  id: string;
  workspaceId: string;
  fileName: string;
  originalPath: string;
  mdPath: string;
  status: "processing" | "completed" | "failed";
  error?: string;
  createdAt: number;
}

const TTL_MS = 10 * 60 * 1000;
let jobs = new Map<string, UploadJob>();

function prune(): void {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.createdAt > TTL_MS) {
      jobs.delete(id);
    }
  }
}

export function createJob(
  workspaceId: string,
  fileName: string,
  originalPath: string,
  mdPath: string,
): UploadJob {
  prune();
  const job: UploadJob = {
    id: randomUUID(),
    workspaceId,
    fileName,
    originalPath,
    mdPath,
    status: "processing",
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);
  return job;
}

export function getJob(id: string): UploadJob | undefined {
  return jobs.get(id);
}

export function getJobsByWorkspace(workspaceId: string): UploadJob[] {
  prune();
  return Array.from(jobs.values()).filter((j) => j.workspaceId === workspaceId);
}

export function completeJob(id: string): void {
  const job = jobs.get(id);
  if (job) job.status = "completed";
}

export function failJob(id: string, error: string): void {
  const job = jobs.get(id);
  if (job) {
    job.status = "failed";
    job.error = error;
  }
}
