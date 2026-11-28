import { handleInputMengantarPullPost } from "@/lib/jobs/heavy-sync-http";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 300;

export async function POST() {
  const auth = await requireRole(canManageInputMengantar);
  if (auth.response) return auth.response;
  return handleInputMengantarPullPost();
}
