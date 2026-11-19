import { completeUpload } from "@/application/storage/upload";
import { completeUploadSchema } from "@/application/storage/upload-contract";
import { filesRoute, notFound, routeId } from "../../../_lib/http";

// Concluir: partes, tamanho, ETag e tipo real verificados no servidor (ARQ §5.3).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await routeId(params);
  if (!id) return notFound();
  return filesRoute(request, completeUploadSchema, ({ deps, actor, input, request: ctx }) => completeUpload(deps, actor, id, input.sha256, ctx));
}
