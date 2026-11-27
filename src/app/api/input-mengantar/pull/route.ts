import { handleInputMengantarPullPost } from "@/lib/jobs/heavy-sync-http";
import { requireApiAccess } from "@/lib/access";

export const maxDuration = 300;

export async function POST() {
  const auth = await requireApiAccess("/api/input-mengantar/pull", "POST");
  if (auth.response) return auth.response;
  return handleInputMengantarPullPost();
}
