import "server-only";
import type { PortalDeps } from "@/application/portal/ports";
import { DOWNLOAD_URL_SECONDS } from "@/application/storage/download";
import { attachmentDisposition } from "@/domain/storage/download-name";
import { objectStorage } from "@/infra/storage/container";
import { ExampleClientReviewSource } from "./review-examples";
import { PrismaPortalStore } from "./store";

// Composição da camada de acesso da Área do Cliente (ADR-042 Fases 4 e 5).

let cached: PortalDeps | undefined;

export function portal(): PortalDeps {
  if (cached) return cached;
  const storage = objectStorage();
  cached = {
    store: new PrismaPortalStore(),
    // ADR-042 D4: exemplos só fora de produção. TODO(ADR-042 D2): ligar a Approval/EditVersion/ReviewComment
    // de feature/paineis-equipa depois da fusão.
    reviews: new ExampleClientReviewSource(process.env.NODE_ENV !== "production"),
    // PDFs das propostas e facturas: o mesmo armazenamento e o mesmo prazo (5 min) dos downloads de ficheiros.
    documents: storage
      ? {
          presign: (doc) => storage.presignGet({
            key: doc.key, expiresInSeconds: DOWNLOAD_URL_SECONDS, contentDisposition: attachmentDisposition(doc.fileName), contentType: "application/pdf",
          }),
        }
      : null,
  };
  return cached;
}
