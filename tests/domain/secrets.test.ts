// Segredos do servidor (docs/security/secrets-and-owner-bootstrap.md §4.1 e §4.2): em produção
// só por ficheiro, o Better Auth com versões, e nenhum valor fraco ou de exemplo aceite.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authSecrets, parseServerEnv, parseStorageToolsEnv } from "@/infra/config/env";
import { parseAuthSecrets, resolveSecretFiles, secretProblem } from "@/infra/config/secrets";

const strong = () => randomBytes(32).toString("hex");
const S1 = strong();
const S2 = strong();

function reader(files: Record<string, string>) {
  return (path: string) => {
    const value = files[path];
    if (value === undefined) throw new Error("ENOENT");
    return value;
  };
}

const PROD = {
  NODE_ENV: "production",
  APP_URL: "https://versaodigitallda.com",
  REDIS_URL: "redis://redis:6379",
  BETTER_AUTH_SECRET_FILE: "/run/secrets/better_auth_secret",
  DATABASE_URL_FILE: "/run/secrets/database_url_app",
};
const FILES = {
  "/run/secrets/better_auth_secret": `1:${S1}\n`,
  "/run/secrets/database_url_app": "postgresql://versaostudio_app:x@postgres:5432/versaostudio\n",
};

describe("segredos por ficheiro", () => {
  it("em produção lê os ficheiros e não deixa os X_FILE no resultado", () => {
    const env = parseServerEnv(PROD, reader(FILES));
    expect(env.DATABASE_URL).toBe("postgresql://versaostudio_app:x@postgres:5432/versaostudio");
    expect(authSecrets(env)).toEqual([{ version: 1, value: S1 }]);
    expect(Object.keys(resolveSecretFiles(PROD, reader(FILES)).env)).not.toContain("BETTER_AUTH_SECRET_FILE");
  });

  it("em produção recusa segredos no ambiente, mesmo válidos", () => {
    const direct = { ...PROD, BETTER_AUTH_SECRET_FILE: undefined, BETTER_AUTH_SECRET: S1 };
    expect(() => parseServerEnv(direct, reader(FILES))).toThrow(/BETTER_AUTH_SECRET \(em produção só por BETTER_AUTH_SECRET_FILE\)/);
    const db = { ...PROD, DATABASE_URL_FILE: undefined, DATABASE_URL: "postgresql://a:b@c/d" };
    expect(() => parseServerEnv(db, reader(FILES))).toThrow(/DATABASE_URL \(em produção só por DATABASE_URL_FILE\)/);
  });

  it("não arranca sem o segredo, com o ficheiro em falta ou vazio", () => {
    expect(() => parseServerEnv({ ...PROD, BETTER_AUTH_SECRET_FILE: undefined }, reader(FILES))).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => parseServerEnv(PROD, reader({ ...FILES, "/run/secrets/better_auth_secret": undefined } as unknown as Record<string, string>))).toThrow(/BETTER_AUTH_SECRET_FILE/);
    expect(() => parseServerEnv(PROD, reader({ ...FILES, "/run/secrets/better_auth_secret": "\n" }))).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("recusa o mesmo segredo no ambiente e em ficheiro", () => {
    expect(() => parseServerEnv({ ...PROD, NODE_ENV: "test", BETTER_AUTH_SECRET: S2 }, reader(FILES))).toThrow(/definido também em BETTER_AUTH_SECRET_FILE/);
  });

  it("recusa BETTER_AUTH_SECRETS e AUTH_SECRET, que o Better Auth leria por cima desta configuração", () => {
    expect(() => parseServerEnv({ ...PROD, BETTER_AUTH_SECRETS: `2:${S2}` }, reader(FILES))).toThrow(/BETTER_AUTH_SECRETS/);
    expect(() => parseServerEnv({ ...PROD, AUTH_SECRET: S2 }, reader(FILES))).toThrow(/AUTH_SECRET/);
  });

  it("fora de produção aceita o ambiente (desenvolvimento e testes)", () => {
    const env = parseServerEnv({ NODE_ENV: "test", APP_URL: "http://localhost:3000", REDIS_URL: "redis://localhost:6379", DATABASE_URL: "postgresql://a:b@c/d", BETTER_AUTH_SECRET: S1 });
    expect(authSecrets(env)).toEqual([{ version: 1, value: S1 }]);
  });

  it("a mensagem de erro nunca tem valores", () => {
    let message = "";
    try {
      parseServerEnv(PROD, reader({ ...FILES, "/run/secrets/better_auth_secret": `1:${"a".repeat(40)}` }));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/BETTER_AUTH_SECRET/);
    expect(message).not.toContain("aaaa");
    expect(message).not.toContain("versaostudio_app:x");
  });
});

describe("ambiente das tarefas de armazenamento (storage-tools, ST-4.4)", () => {
  const TOOLS = {
    NODE_ENV: "production", DATABASE_URL_FILE: "/run/secrets/database_url_app", R2_FILES_SECRET_ACCESS_KEY_FILE: "/run/secrets/r2_files_secret_access_key",
    R2_FILES_ENDPOINT: "https://conta.r2.cloudflarestorage.com", R2_FILES_BUCKET: "versaostudio-app", R2_FILES_ACCESS_KEY_ID: "a".repeat(32),
  };
  const TOOL_FILES = { "/run/secrets/database_url_app": FILES["/run/secrets/database_url_app"], "/run/secrets/r2_files_secret_access_key": "b".repeat(64) };

  it("arranca só com a base e o R2: sem o segredo do Better Auth, o Redis nem o URL da app", () => {
    const env = parseStorageToolsEnv(TOOLS, reader(TOOL_FILES));
    expect(env).toMatchObject({ DATABASE_URL: "postgresql://versaostudio_app:x@postgres:5432/versaostudio", R2_FILES_BUCKET: "versaostudio-app" });
    expect(Object.keys(env)).not.toContain("BETTER_AUTH_SECRET");
  });

  it("mantém as regras: segredo no ambiente recusado em produção, R2 todo ou nada, só https", () => {
    expect(() => parseStorageToolsEnv({ ...TOOLS, DATABASE_URL: "postgresql://a:b@c/d" }, reader(TOOL_FILES))).toThrow(/DATABASE_URL/);
    expect(() => parseStorageToolsEnv({ ...TOOLS, R2_FILES_BUCKET: undefined }, reader(TOOL_FILES))).toThrow(/R2_FILES_\*/);
    expect(() => parseStorageToolsEnv({ ...TOOLS, R2_FILES_ENDPOINT: "http://conta.r2.cloudflarestorage.com" }, reader(TOOL_FILES))).toThrow(/R2_FILES_ENDPOINT/);
  });
});

describe("segredo do Better Auth com versões", () => {
  it("uma linha por versão, a primeira a actual", () => {
    expect(parseAuthSecrets(`2:${S2}\n1:${S1}\n`)).toEqual([{ version: 2, value: S2 }, { version: 1, value: S1 }]);
  });

  it("um só segredo sem versão conta como versão 1", () => {
    expect(parseAuthSecrets(S1)).toEqual([{ version: 1, value: S1 }]);
  });

  it("recusa versões repetidas, formato misto e ficheiro vazio", () => {
    expect(() => parseAuthSecrets(`1:${S1}\n1:${S2}`)).toThrow(/repetida/);
    expect(() => parseAuthSecrets(`2:${S2}\n${S1}`)).toThrow(/formato/);
    expect(() => parseAuthSecrets(" \n")).toThrow(/vazio/);
  });

  it("recusa qualquer versão fraca, não só a actual", () => {
    expect(() => parseAuthSecrets(`2:${S2}\n1:${"ab".repeat(20)}`)).toThrow(/versão 1/);
  });
});

describe("força do segredo", () => {
  it("aceita segredos aleatórios (hex e base64url de 32 bytes)", () => {
    expect(secretProblem(randomBytes(32).toString("hex"))).toBeNull();
    expect(secretProblem(randomBytes(32).toString("base64url"))).toBeNull();
  });

  it("recusa curtos, de exemplo e de baixa entropia", () => {
    expect(secretProblem(randomBytes(8).toString("hex"))).toBe("short");
    expect(secretProblem(`changeme-${randomBytes(24).toString("hex")}`)).toBe("placeholder");
    expect(secretProblem("better-auth-secret-12345678901234567890")).toBe("placeholder");
    expect(secretProblem("s".repeat(64))).toBe("low_entropy");
    expect(secretProblem("abab".repeat(16))).toBe("low_entropy");
  });
});

describe("envio de e-mail (RESEND_API_KEY, EMAIL_FROM; ADR-020)", () => {
  const KEY = "re_TestKey_1234567890abcdef";
  const files = { ...FILES, "/run/secrets/resend_api_key": `${KEY}\n` };
  const withKey = { ...PROD, RESEND_API_KEY_FILE: "/run/secrets/resend_api_key" };
  const message = (source: Record<string, string>, read = reader(files)) => {
    try {
      parseServerEnv(source, read);
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("sem nenhuma, ou com o ficheiro da chave vazio e sem remetente: arranca sem e-mail", () => {
    expect(parseServerEnv(PROD, reader(FILES)).RESEND_API_KEY).toBeUndefined();
    expect(parseServerEnv(withKey, reader({ ...FILES, "/run/secrets/resend_api_key": "\n" })).RESEND_API_KEY).toBeUndefined();
  });

  it("com a chave por ficheiro e o remetente: arranca com e-mail", () => {
    const env = parseServerEnv({ ...withKey, EMAIL_FROM: "Versão Digital <nao-responder@mail.versaodigitallda.com>" }, reader(files));
    expect(env.RESEND_API_KEY).toBe(KEY);
    expect(env.EMAIL_FROM).toBe("Versão Digital <nao-responder@mail.versaodigitallda.com>");
    expect(parseServerEnv({ ...withKey, EMAIL_FROM: "nao-responder@mail.versaodigitallda.com" }, reader(files)).EMAIL_FROM).toBe("nao-responder@mail.versaodigitallda.com");
  });

  it("uma sem a outra não arranca, e a mensagem não tem a chave", () => {
    expect(message(withKey)).toMatch(/RESEND_API_KEY\+EMAIL_FROM/);
    expect(message(withKey)).not.toContain(KEY);
    expect(message({ ...PROD, EMAIL_FROM: "a@b.ao" })).toMatch(/RESEND_API_KEY\+EMAIL_FROM/);
  });

  it("em produção a chave só por ficheiro; formato do Resend; remetente sem quebras de linha", () => {
    expect(message({ ...PROD, RESEND_API_KEY: KEY, EMAIL_FROM: "a@b.ao" })).toMatch(/RESEND_API_KEY \(em produção só por RESEND_API_KEY_FILE\)/);
    expect(message({ ...withKey, EMAIL_FROM: "a@b.ao" }, reader({ ...FILES, "/run/secrets/resend_api_key": "sk_live_abcdefghijklmnopqrstu" }))).toMatch(/RESEND_API_KEY/);
    for (const from of ["sem-arroba", "Nome <a@b.ao>\nBcc: x@y.ao", "a@b.ao, c@d.ao", "<a@b.ao>"]) {
      expect(message({ ...withKey, EMAIL_FROM: from }), from).toMatch(/EMAIL_FROM/);
    }
  });
});
