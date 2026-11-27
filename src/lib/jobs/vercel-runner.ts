import { after } from "next/server";
import { createJobRunner, type JobRunner } from "@/lib/jobs/runner";

/**
 * Vercel: `after()` dari next/server, masih di invocation yang sama (maxDuration).
 * Cloudflare Workflow menyusul di S4 lewat JobRunner yang sama.
 */
export function createVercelJobRunner(): JobRunner {
  return createJobRunner((work) => {
    after(() => work());
  });
}
