import { adminApi } from "@/lib/api";

export async function pollJob(jobId, onProgress, every = 2500) {
  for (;;) {
    await new Promise((r) => setTimeout(r, every));
    const { data } = await adminApi.get(`/ai/jobs/${jobId}`);
    if (data.status === "done") return data.result;
    if (data.status === "failed") throw new Error(data.error || "The AI job failed");
    onProgress?.(data.progress);
  }
}
