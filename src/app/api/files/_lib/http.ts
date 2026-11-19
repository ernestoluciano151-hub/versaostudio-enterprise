import "server-only";
import type { z } from "zod";
import { resolveActor } from "@/application/identity/resolve-actor";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { UploadDeps, UploadResult } from "@/application/storage/upload";
import type { Actor } from "@/domain/identity/authorization";
import { serverEnv } from "@/infra/config/env";
import { identity } from "@/infra/identity/container";
import { uploads } from "@/infra/storage/container";
import { ID_PATTERN, MAX_JSON_BYTES, failureResponse, isJsonContentType, sameOriginRequest } from "./request-rules";

// Moldura comum das rotas /api/files/uploads (ADR-016 §2.2): origem, corpo, sessão e 2FA no
// servidor, e a tradução do resultado do caso de uso para HTTP. Nada de URLs nem de erros internos
// nas respostas de erro ou nos registos.

const NO_STORE = { "Cache-Control": "no-store" } as const;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

interface Context<I> {
  readonly actor: Actor;
  readonly deps: UploadDeps;
  readonly input: I;
  readonly request: StorageRequestContext;
}

export async function filesRoute<I, T>(
  request: Request,
  schema: z.ZodType<I> | null,
  run: (ctx: Context<I>) => Promise<UploadResult<T>>,
): Promise<Response> {
  try {
    if (!sameOriginRequest(request.headers, new URL(serverEnv().APP_URL).origin, request.method)) {
      return json(403, { error: "cross_origin", message: "Pedido recusado." });
    }
    let input = undefined as I;
    if (schema) {
      if (!isJsonContentType(request.headers)) return json(415, { error: "invalid_input", message: "Envie JSON." });
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > MAX_JSON_BYTES) return json(413, { error: "invalid_input", message: "Pedido demasiado grande." });
      const text = await request.text();
      if (text.length > MAX_JSON_BYTES) return json(413, { error: "invalid_input", message: "Pedido demasiado grande." });
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return json(400, { error: "invalid_input", message: "JSON inválido." });
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return json(400, { error: "invalid_input", message: issue ? `${issue.path.join(".") || "pedido"}: ${issue.message}` : "Pedido inválido." });
      }
      input = parsed.data;
    }

    const resolution = await resolveActor(identity(), request.headers);
    if (resolution.status !== "ok") return json(401, { error: "unauthenticated", message: "Sessão inválida. Entre de novo." });

    const deps = uploads();
    if (!deps) return json(503, { error: "unavailable", message: "O armazenamento de ficheiros não está configurado." });

    const result = await run({
      actor: resolution.actor, deps, input,
      request: { ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent") },
    });
    if (result.ok) {
      const body: Record<string, unknown> = { ...result };
      delete body.ok;
      return json(200, body);
    }
    const f = failureResponse(result);
    return json(f.status, f.body, f.headers);
  } catch (error) {
    // Só o nome do erro: a mensagem pode trazer dados do pedido.
    console.error(`[files] ${request.method} ${new URL(request.url).pathname.replace(/\/uploads\/[^/]+/, "/uploads/:id")}: ${error instanceof Error ? error.name : "erro"}`);
    return json(503, { error: "unavailable", message: "Serviço indisponível. Tente daqui a pouco." });
  }
}

/** Id da rota: o mesmo formato das chaves; outro → 404 sem consultar nada. */
export async function routeId(params: Promise<{ id: string }>): Promise<string | null> {
  const { id } = await params;
  return ID_PATTERN.test(id) ? id : null;
}

export const notFound = () => json(404, { error: "not_found", message: "Não encontrado." });
