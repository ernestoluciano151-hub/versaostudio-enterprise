import "server-only";
import { randomUUID } from "node:crypto";
import type { DeliverableDeps } from "@/application/delivery/deliverables";
import type { StorageAdminDeps } from "@/application/storage/admin";
import type { CategoryDeps } from "@/application/storage/categories";
import type { DownloadDeps } from "@/application/storage/download";
import type { LibraryDeps, PurgeDeps } from "@/application/storage/library";
import type { ObjectStorage } from "@/application/storage/ports";
import type { UploadDeps } from "@/application/storage/upload";
import { redis } from "@/infra/cache/redis";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { serverEnv } from "@/infra/config/env";
import { PrismaDeletionStore } from "@/infra/governance/deletion-store";
import { PrismaDeliverableStore } from "./deliverable-store";
import { PrismaDownloadStore, PrismaReleaseStore } from "./download-store";
import { PrismaCategoryStore, PrismaLibraryStore } from "./library-store";
import { R2ObjectStorage } from "./r2-storage";
import { PrismaStorageAdminStore } from "./storage-admin-store";
import { PrismaUploadStore } from "./upload-store";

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

// Uploads (fase 5). null sem R2_FILES_*: as rotas respondem 503 («armazenamento indisponível»).
export function uploads(): UploadDeps | null {
  const storage = objectStorage();
  const bucket = serverEnv().R2_FILES_BUCKET;
  if (!storage || !bucket) return null;
  return {
    store: new PrismaUploadStore(bucket),
    storage,
    limiter: new RedisRateLimiter(redis()),
    ids: { newId: () => randomUUID() },
    clock: { now: () => new Date() },
  };
}

// Downloads (fase 6). null sem R2_FILES_*, como os uploads.
export function downloads(): DownloadDeps | null {
  const storage = objectStorage();
  if (!storage) return null;
  return { store: new PrismaDownloadStore(), storage, limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}

// Libertação administrativa (ST-6.3): só a base, não precisa do R2.
export function releases(): PrismaReleaseStore {
  return new PrismaReleaseStore();
}

// Biblioteca (fase 7). Ver, renomear, mover, eliminar e restaurar só tocam na base.
export function library(): LibraryDeps {
  return { store: new PrismaLibraryStore(), clock: { now: () => new Date() }, limiter: new RedisRateLimiter(redis()), deletions: new PrismaDeletionStore() };
}

// Eliminação definitiva à mão: precisa do R2. null sem R2_FILES_* (a página diz «indisponível»).
export function purges(): PurgeDeps | null {
  const storage = objectStorage();
  return storage ? { ...library(), storage } : null;
}

export function categories(): CategoryDeps {
  return { store: new PrismaCategoryStore(), limiter: new RedisRateLimiter(redis()) };
}

// Entregáveis no backoffice (ADR-027). Não precisa do R2: nada sai do armazenamento aqui (os
// ficheiros eliminados seguem a eliminação da biblioteca, com 30 dias de restauro).
export function deliverables(): DeliverableDeps {
  return {
    store: new PrismaDeliverableStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() }, releases: new PrismaReleaseStore(),
    deletions: new PrismaDeletionStore(),
  };
}
