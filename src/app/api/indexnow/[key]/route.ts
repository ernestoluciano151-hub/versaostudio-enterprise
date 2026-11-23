import { indexNowKeyFile } from "@/domain/content/indexnow";
import { serverEnv } from "@/infra/config/env";

// Ficheiro da chave IndexNow (ADR-030 §2.2). Público em /<chave>.txt por um rewrite do next.config.ts;
// a chave vem de INDEXNOW_KEY em tempo de execução. Outra chave, ou nenhuma configurada: 404.
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const file = indexNowKeyFile(serverEnv().INDEXNOW_KEY, key);
  return new Response(file.body, {
    status: file.status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": file.status === 200 ? "public, max-age=3600" : "no-store" },
  });
}
