import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { attachmentDisposition, safeFileName } from "@/domain/storage/download-name";
import { compositeEtag, isMd5Base64, md5Base64ToHex, normalizeEtag } from "@/domain/storage/integrity";
import { InvalidObjectKeyError, objectKey, organizationPrefix, parseObjectKey } from "@/domain/storage/object-key";
import { STORAGE_DEFAULTS, expectedPartBytes, planUpload } from "@/domain/storage/upload-plan";
import { parseServerEnv } from "@/infra/config/env";

const MiB = 1024n * 1024n;

describe("chave do objecto (ADR-016 §2.3)", () => {
  it("é org/{org}/files/{id} e volta a ler-se", () => {
    const key = objectKey("org_12345678", "file_abcdefgh");
    expect(key).toBe("org/org_12345678/files/file_abcdefgh");
    expect(parseObjectKey(key)).toEqual({ organizationId: "org_12345678", fileId: "file_abcdefgh" });
    expect(organizationPrefix("org_12345678")).toBe("org/org_12345678/files/");
  });

  it("recusa ids que permitiriam escolher outro caminho", () => {
    for (const bad of ["", "curto", "../../etc/passwd", "org/x/files/y", "a b c d e f g h", "ç".repeat(10), "x".repeat(65)]) {
      expect(() => objectKey(bad, "file_abcdefgh")).toThrow(InvalidObjectKeyError);
      expect(() => objectKey("org_12345678", bad)).toThrow(InvalidObjectKeyError);
    }
  });

  it("não aceita chaves fora do formato", () => {
    for (const bad of ["org/org_12345678/files/", "org/org_12345678/files/file_abcdefgh/../x", "/org/org_12345678/files/file_abcdefgh", "organizations/org_12345678/projects/p/x/file_abcdefgh"]) {
      expect(parseObjectKey(bad)).toBeNull();
    }
  });
});

describe("plano de envio (limites do R2 e ST-0.4)", () => {
  it("até 32 MiB: um PUT único", () => {
    expect(planUpload(1n)).toEqual({ mode: "single", sizeBytes: 1n });
    expect(planUpload(32n * MiB)).toEqual({ mode: "single", sizeBytes: 32n * MiB });
  });

  it("acima de 32 MiB: multipart com partes de 8 MiB, todas iguais menos a última", () => {
    const plan = planUpload(32n * MiB + 1n);
    expect(plan).toMatchObject({ mode: "multipart", partBytes: 8n * MiB, partCount: 5, lastPartBytes: 1n });
  });

  it("5 GB (o máximo) dá 597 partes, abaixo de 10 000", () => {
    const plan = planUpload(STORAGE_DEFAULTS.maxFileBytes);
    if (typeof plan === "string" || plan.mode !== "multipart") throw new Error("esperava multipart");
    expect(plan.partCount).toBe(597);
    expect(BigInt(plan.partCount - 1) * plan.partBytes + plan.lastPartBytes).toBe(STORAGE_DEFAULTS.maxFileBytes);
    expect(plan.lastPartBytes).toBeGreaterThan(0n);
    expect(plan.lastPartBytes).toBeLessThanOrEqual(plan.partBytes);
    expect(expectedPartBytes(plan, 1)).toBe(8n * MiB);
    expect(expectedPartBytes(plan, 597)).toBe(plan.lastPartBytes);
    expect(expectedPartBytes(plan, 0)).toBeNull();
    expect(expectedPartBytes(plan, 598)).toBeNull();
    expect(expectedPartBytes(plan, 1.5)).toBeNull();
  });

  it("vazio e acima do máximo são recusados", () => {
    expect(planUpload(0n)).toBe("empty");
    expect(planUpload(-1n)).toBe("empty");
    expect(planUpload(STORAGE_DEFAULTS.maxFileBytes + 1n)).toBe("too_large");
  });

  it("com um máximo maior, a parte cresce para nunca passar 10 000 partes", () => {
    const policy = { ...STORAGE_DEFAULTS, maxFileBytes: 200n * 1024n * MiB };
    const plan = planUpload(200n * 1024n * MiB, policy);
    if (typeof plan === "string" || plan.mode !== "multipart") throw new Error("esperava multipart");
    expect(plan.partCount).toBeLessThanOrEqual(10_000);
    expect(plan.partBytes % MiB).toBe(0n);
  });

  it("uma parte configurada abaixo de 5 MiB sobe para o mínimo do R2", () => {
    const plan = planUpload(40n * MiB, { ...STORAGE_DEFAULTS, partBytes: 1n * MiB });
    expect(plan).toMatchObject({ mode: "multipart", partBytes: 5n * MiB, partCount: 8 });
  });
});

describe("integridade (ADR-016 §2.5)", () => {
  it("ETag composto igual ao exemplo da documentação do R2", () => {
    expect(compositeEtag(["bce6bf66aeb76c7040fdd5f4eccb78e6", "8165449fc15bbf43d3b674595cbcc406"])).toBe("f77dc0eecdebcd774a2a22cb393ad2ff-2");
    expect(compositeEtag(['"BCE6BF66AEB76C7040FDD5F4ECCB78E6"', '"8165449fc15bbf43d3b674595cbcc406"'])).toBe("f77dc0eecdebcd774a2a22cb393ad2ff-2");
  });

  it("recusa listas vazias e ETags que não são MD5", () => {
    expect(() => compositeEtag([])).toThrow();
    expect(() => compositeEtag(["xyz"])).toThrow();
    expect(() => compositeEtag(["f77dc0eecdebcd774a2a22cb393ad2ff-2"])).toThrow();
  });

  it("Content-MD5 em base64 ↔ hex", () => {
    const body = Buffer.from("versao digital");
    const b64 = createHash("md5").update(body).digest("base64");
    expect(isMd5Base64(b64)).toBe(true);
    expect(md5Base64ToHex(b64)).toBe(createHash("md5").update(body).digest("hex"));
    expect(md5Base64ToHex("nao-e-md5")).toBeNull();
    expect(isMd5Base64(createHash("sha256").update(body).digest("base64"))).toBe(false);
    expect(normalizeEtag(' W/"ABC" ')).toBe("abc");
  });
});

describe("nome do ficheiro no download (RFC 6266)", () => {
  it("mantém acentos em filename* e dá uma alternativa ASCII", () => {
    expect(attachmentDisposition("Casamento Ana & João — final.mp4")).toBe(
      `attachment; filename="Casamento Ana & Joao _ final.mp4"; filename*=UTF-8''Casamento%20Ana%20%26%20Jo%C3%A3o%20%E2%80%94%20final.mp4`,
    );
  });

  it("não deixa injectar parâmetros, quebras de linha nem caminhos", () => {
    const header = attachmentDisposition('../../evil"; filename="x.exe\r\nSet-Cookie: a=b');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.match(/filename="/g)).toHaveLength(1);
    expect(safeFileName("../../segredo.pdf")).toBe("segredo.pdf");
    expect(safeFileName("C:\\Users\\x\\video.mov")).toBe("video.mov");
    expect(safeFileName("...")).toBe("ficheiro");
    expect(safeFileName("\u0000\u0007")).toBe("ficheiro");
    expect([...safeFileName("a".repeat(500))]).toHaveLength(180);
  });
});

describe("configuração do armazenamento (R2_FILES_*)", () => {
  // Como em produção: os segredos chegam por ficheiro (X_FILE), lidos aqui de memória.
  const files: Record<string, string> = {
    "/run/secrets/better_auth_secret": "1:9f3c1a7e5b2d8046c1e9a3f7b5d2c8e04a6f1b3d7c9e2a5f8b1d4c7e0a3f6b9d\n",
    "/run/secrets/database_url_app": "postgresql://u:p@h/db\n",
    "/run/secrets/r2_files_secret_access_key": `${"s".repeat(64)}\n`,
  };
  const read = (path: string) => {
    const value = files[path];
    if (value === undefined) throw new Error("ENOENT");
    return value;
  };
  const parse = (source: Record<string, string | undefined>) => parseServerEnv(source, read);
  const base = {
    NODE_ENV: "production", APP_URL: "https://versaodigitallda.com", DATABASE_URL_FILE: "/run/secrets/database_url_app",
    REDIS_URL: "redis://h:6379", BETTER_AUTH_SECRET_FILE: "/run/secrets/better_auth_secret",
  };
  const r2 = {
    R2_FILES_ENDPOINT: "https://conta.r2.cloudflarestorage.com", R2_FILES_BUCKET: "versaostudio-app",
    R2_FILES_ACCESS_KEY_ID: "k".repeat(32), R2_FILES_SECRET_ACCESS_KEY_FILE: "/run/secrets/r2_files_secret_access_key",
  };

  it("sem nenhuma: arranca sem armazenamento; com as 4: arranca com ele", () => {
    expect(parse(base).R2_FILES_BUCKET).toBeUndefined();
    expect(parse({ ...base, ...r2 }).R2_FILES_BUCKET).toBe("versaostudio-app");
  });

  it("com só algumas, não arranca, e a mensagem não tem valores", () => {
    const { R2_FILES_SECRET_ACCESS_KEY_FILE: _secret, ...partial } = r2;
    void _secret;
    let message = "";
    try {
      parse({ ...base, ...partial });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/R2_FILES_\*/);
    expect(message).not.toContain(r2.R2_FILES_ACCESS_KEY_ID);
    expect(message).not.toContain("conta.r2.cloudflarestorage.com");
  });

  it("em produção só https; http só para o S3 local fora de produção", () => {
    expect(() => parse({ ...base, ...r2, R2_FILES_ENDPOINT: "http://conta.r2.cloudflarestorage.com" })).toThrow(/R2_FILES_ENDPOINT/);
    expect(() => parse({ ...base, ...r2, R2_FILES_ENDPOINT: "http://127.0.0.1:7070" })).toThrow(/R2_FILES_ENDPOINT/);
    expect(parse({ ...base, ...r2, NODE_ENV: "test", R2_FILES_ENDPOINT: "http://127.0.0.1:7070" }).R2_FILES_ENDPOINT).toBe("http://127.0.0.1:7070");
    expect(() => parse({ ...base, ...r2, NODE_ENV: "test", R2_FILES_ENDPOINT: "http://exemplo.com" })).toThrow(/R2_FILES_ENDPOINT/);
  });

  it("endpoint com caminho, query ou credenciais é recusado (o bucket vai em R2_FILES_BUCKET)", () => {
    for (const bad of [
      "https://conta.r2.cloudflarestorage.com/versaostudio-app",
      "https://conta.r2.cloudflarestorage.com/versaostudio-app/",
      "https://conta.r2.cloudflarestorage.com?x=1",
      "https://user:pass@conta.r2.cloudflarestorage.com",
    ]) {
      expect(() => parse({ ...base, ...r2, R2_FILES_ENDPOINT: bad })).toThrow(/R2_FILES_ENDPOINT/);
    }
    expect(parse({ ...base, ...r2, R2_FILES_ENDPOINT: "https://conta.r2.cloudflarestorage.com/" }).R2_FILES_ENDPOINT).toBeDefined();
  });

  it("nome do bucket inválido é recusado", () => {
    expect(() => parse({ ...base, ...r2, R2_FILES_BUCKET: "Bucket_Errado" })).toThrow(/R2_FILES_BUCKET/);
  });
});
