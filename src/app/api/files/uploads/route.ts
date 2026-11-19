import { startUpload } from "@/application/storage/upload";
import { startUploadSchema } from "@/application/storage/upload-contract";
import { filesRoute } from "../_lib/http";

// Iniciar um upload (ST-5.1, ARQ §5.1): valida, reserva a quota e devolve o plano. Sem URLs aqui.
export async function POST(request: Request) {
  return filesRoute(request, startUploadSchema, ({ deps, actor, input, request: ctx }) => startUpload(deps, actor, input, ctx));
}
