import { uploadStatus } from "@/application/storage/upload";
import { filesRoute, notFound, routeId } from "../../_lib/http";

// Estado de um upload e partes já recebidas, para retomar (ARQ §5.2).
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await routeId(params);
  if (!id) return notFound();
  return filesRoute(request, null, ({ deps, actor }) => uploadStatus(deps, actor, id));
}
