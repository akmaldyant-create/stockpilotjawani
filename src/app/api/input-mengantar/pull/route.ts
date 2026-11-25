import { handleInputMengantarPullPost } from "@/lib/jobs/heavy-sync-http";

export const maxDuration = 300;

export async function POST() {
  return handleInputMengantarPullPost();
}
