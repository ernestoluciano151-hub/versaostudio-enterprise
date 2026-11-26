import "server-only";
import type { PortalDeps } from "@/application/portal/ports";
import { ExampleClientReviewSource } from "./review-examples";
import { PrismaPortalStore } from "./store";

// Composição da camada de acesso da Área do Cliente (ADR-036 Fase 4).

let cached: PortalDeps | undefined;

export function portal(): PortalDeps {
  cached ??= {
    store: new PrismaPortalStore(),
    // ADR-036 D4: exemplos só fora de produção. TODO(ADR-036 D2): ligar a Approval/EditVersion/ReviewComment
    // de feature/paineis-equipa depois da fusão.
    reviews: new ExampleClientReviewSource(process.env.NODE_ENV !== "production"),
  };
  return cached;
}
