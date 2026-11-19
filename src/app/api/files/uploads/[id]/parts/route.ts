import { requestPartUrls } from "@/application/storage/upload";
import { partUrlsSchema } from "@/application/storage/upload-contract";
import { filesRoute, notFound, routeId } from "../../../_lib/http";

// URLs de envio por parte, em lotes de até 20, com o Content-MD5 de cada uma assinado (ARQ §5.2).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await routeId(params);
  if (!id) return notFound();
  return filesRoute(request, partUrlsSchema, ({ deps, actor, input }) => requestPartUrls(deps, actor, id, input));
}
