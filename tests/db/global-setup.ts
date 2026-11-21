// Pilha descartável dos testes da base de dados (tests/support/stack.ts, partilhada com os testes no
// browser): os testes ligam-se como dono e como versaostudio_app. No fim tudo é removido.
import type { TestProject } from "vitest/node";
import { startStack } from "../support/stack";

declare module "vitest" {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    redisUrl: string;
    migrateOutput: string;
    container: string;
    s3Endpoint: string;
    s3AccessKey: string;
    s3SecretKey: string;
    scannerUrl: string;
    clamdHost: string;
    clamdPort: number;
    clamdContainer: string;
  }
}

export default async function setup(project: TestProject): Promise<() => void> {
  const s = await startStack(`vs-dbtest-${process.pid}`);
  project.provide("ownerUrl", s.ownerUrl);
  project.provide("appUrl", s.appUrl);
  project.provide("scannerUrl", s.scannerUrl);
  project.provide("redisUrl", s.redisUrl);
  project.provide("migrateOutput", s.migrateOutput);
  project.provide("container", s.container);
  project.provide("clamdHost", s.clamdHost);
  project.provide("clamdPort", s.clamdPort);
  project.provide("clamdContainer", s.clamdContainer);
  project.provide("s3Endpoint", s.s3Endpoint);
  project.provide("s3AccessKey", s.s3AccessKey);
  project.provide("s3SecretKey", s.s3SecretKey);
  return s.teardown;
}
