import "server-only";
import type { StorageAdminDeps } from "@/application/storage/admin";
import type { ObjectStorage } from "@/application/storage/ports";
import { serverEnv } from "@/infra/config/env";
import { R2ObjectStorage } from "./r2-storage";
import { PrismaStorageAdminStore } from "./storage-admin-store";

// Um só cliente S3 por processo. Sem as variáveis R2_FILES_* a aplicação funciona sem
// armazenamento de ficheiros: quem precisar dele recebe null e responde «indisponível».
const globalForStorage = globalThis as unknown as { objectStorage?: ObjectStorage | null };

export function objectStorage(): ObjectStorage | null {
  if (globalForStorage.objectStorage !== undefined) return globalForStorage.objectStorage;
  const env = serverEnv();
  globalForStorage.objectStorage =
    env.R2_FILES_ENDPOINT && env.R2_FILES_BUCKET && env.R2_FILES_ACCESS_KEY_ID && env.R2_FILES_SECRET_ACCESS_KEY
      ? new R2ObjectStorage({
          endpoint: env.R2_FILES_ENDPOINT,
          bucket: env.R2_FILES_BUCKET,
          accessKeyId: env.R2_FILES_ACCESS_KEY_ID,
          secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY,
        })
      : null;
  return globalForStorage.objectStorage;
}

// Painel e política de armazenamento (fase 4). Sem estado: um store por chamada chega.
export function storageAdmin(): StorageAdminDeps {
  return { store: new PrismaStorageAdminStore() };
}
