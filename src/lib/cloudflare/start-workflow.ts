import { sanitizeJobError } from "@/lib/jobs/types";

export interface WorkflowCreateBinding {
  create(options: { params: { jobId: string } }): Promise<unknown>;
}

/**
 * Buat instance Workflow. Kalau gagal, job langsung FAILED dengan pesan
 * yang sudah dibuang URL-nya. Jangan biarkan status RUNNING sampai dianggap basi.
 */
export async function startCloudflareWorkflow(args: {
  binding: WorkflowCreateBinding;
  jobId: string;
  markFailed: (jobId: string, error: unknown) => Promise<unknown>;
}): Promise<void> {
  try {
    await args.binding.create({ params: { jobId: args.jobId } });
  } catch (error) {
    await args.markFailed(args.jobId, error);
    throw new Error(sanitizeJobError(error));
  }
}
