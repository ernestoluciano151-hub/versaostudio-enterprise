import { z } from "zod";
import { abortUpload } from "@/application/storage/upload";
import { filesRoute, notFound, routeId } from "../../../_lib/http";

// Cancelar: aborta o multipart (ou apaga o objecto do envio único) e liberta a reserva (ARQ §5.6).
const emptyBody = z.strictObject({});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await routeId(params);
  if (!id) return notFound();
  return filesRoute(request, emptyBody, ({ deps, actor, request: ctx }) => abortUpload(deps, actor, id, ctx));
}
