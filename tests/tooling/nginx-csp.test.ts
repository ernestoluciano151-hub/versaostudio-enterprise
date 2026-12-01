// CSP do Nginx (fase 6, ADR-019), com a configuração real: o nginx:1.28-alpine de produção arranca
// com os templates e snippets do repositório e o mesmo filtro de substituição do docker-compose.yml,
// e o teste lê os cabeçalhos que ele devolve. Prova que a origem do R2 chega ao connect-src (os
// envios), que sem ela a CSP fecha em vez de abrir, e que nenhuma location perde o cabeçalho.
//
// Precisa de Docker e do openssl (o CI tem os dois). Na imagem (docker build) não há Docker: ignorado.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const DOMAIN = "csp.versaostudio.test";
const R2 = "https://0123456789abcdef.r2.cloudflarestorage.com";

function available(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const RUN = available("docker", ["info"]) && available("openssl", ["version"]);
const started: string[] = [];
let certDir = "";

afterAll(() => {
  for (const name of started) execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" });
  if (certDir) rmSync(certDir, { recursive: true, force: true });
});

/** O filtro do docker-compose.yml, para o teste usar exactamente o mesmo. */
function composeFilter(): string {
  const m = readFileSync(join(ROOT, "docker-compose.yml"), "utf8").match(/NGINX_ENVSUBST_FILTER:\s*(\S+)/);
  if (!m) throw new Error("NGINX_ENVSUBST_FILTER em falta no docker-compose.yml");
  return m[1]!;
}

function startNginx(origin: string): number {
  if (!certDir) {
    certDir = mkdtempSync(join(tmpdir(), "vs-csp-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${DOMAIN}`,
      "-keyout", join(certDir, "privkey.pem"), "-out", join(certDir, "fullchain.pem")], { stdio: "ignore" });
  }
  const name = `vs-csp-${process.pid}-${started.length}`;
  execFileSync("docker", [
    "run", "-d", "--rm", "--name", name, "-p", "127.0.0.1::443", "--add-host", "app:127.0.0.1",
    "-e", `APP_DOMAIN=${DOMAIN}`, "-e", `R2_FILES_ORIGIN=${origin}`, "-e", `NGINX_ENVSUBST_FILTER=${composeFilter()}`,
    "-v", `${join(ROOT, "deploy/nginx/templates")}:/etc/nginx/templates:ro`,
    "-v", `${join(ROOT, "deploy/nginx/snippets")}:/etc/nginx/snippets:ro`,
    "-v", `${certDir}:/etc/letsencrypt/live/${DOMAIN}:ro`,
    "nginx:1.28-alpine",
  ], { stdio: "ignore" });
  started.push(name);
  return Number(execFileSync("docker", ["port", name, "443/tcp"], { encoding: "utf8" }).trim().split(":").pop());
}

function get(port: number, path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path, servername: DOMAIN, headers: { host: DOMAIN }, rejectUnauthorized: false }, (res) => {
      res.resume();
      ok({ status: res.statusCode ?? 0, headers: res.headers });
    });
    req.on("error", fail);
    req.end();
  });
}

async function waitUp(port: number): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (await get(port, "/").then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("o Nginx não arrancou");
}

function directives(csp: string): Map<string, string[]> {
  return new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k!, v]));
}

const CF_SCRIPT = "https://static.cloudflareinsights.com/beacon.min.js";
const CF_REPORT = "https://cloudflareinsights.com";
const TURNSTILE = "https://challenges.cloudflare.com";
// ADR-041 D7: as fotografias e os vídeos do site vêm do subdomínio do R2; o backoffice e a API não o têm.
const MEDIA = "https://media.versaodigitallda.com";
// ADR-031 §2.3: o backoffice e a API com a CSP de antes; o resto (site público e 404) também com o Web Analytics.
const ADMIN_PATHS = ["/admin", "/admin/ficheiros", "/admin/entrar", "/api", "/api/files/abc12345/download", "/api/auth/get-session"];
const SITE_PATHS = ["/", "/servicos/fotografia", "/nao-existe", "/administracao", "/apis", "/_next/static/x.js"];

describe.runIf(RUN)("CSP do Nginx (configuração real)", () => {
  it("com a origem do R2: connect-src deixa os envios irem para lá; o site público também mede visitas", async () => {
    const port = startNginx(R2);
    await waitUp(port);
    // A aplicação não existe aqui (502): o cabeçalho tem de vir mesmo nas respostas de erro (always).
    for (const path of [...ADMIN_PATHS, ...SITE_PATHS]) {
      const res = await get(port, path);
      const csp = String(res.headers["content-security-policy"] ?? "");
      const d = directives(csp);
      const site = SITE_PATHS.includes(path);
      expect(d.get("connect-src"), path).toEqual(site ? ["'self'", R2, CF_REPORT] : ["'self'", R2]);
      expect(d.get("script-src"), path).toEqual(site ? ["'self'", "'unsafe-inline'", CF_SCRIPT, TURNSTILE] : ["'self'", "'unsafe-inline'"]);
      // O iframe do Turnstile (ADR-032 §2.3): só no site; no backoffice, nenhum iframe (cai no default-src 'self').
      expect(d.get("frame-src"), path).toEqual(site ? [TURNSTILE] : undefined);
      expect(d.get("img-src"), path).toEqual(site ? ["'self'", "data:", "blob:", MEDIA] : ["'self'", "data:", "blob:"]);
      expect(d.get("media-src"), path).toEqual(site ? ["'self'", MEDIA] : ["'self'"]);
      expect(d.get("default-src"), path).toEqual(["'self'"]);
      expect(d.get("frame-ancestors"), path).toEqual(["'none'"]);
      expect(d.get("object-src"), path).toEqual(["'none'"]);
      expect(d.get("form-action"), path).toEqual(["'self'"]);
      expect(d.get("base-uri"), path).toEqual(["'self'"]);
      expect(csp, path).not.toContain("*");
      expect(csp, path).not.toContain("${");
      // Os outros cabeçalhos de segurança continuam lá (add_header numa location substitui os herdados).
      expect(res.headers["x-frame-options"], path).toBe("DENY");
      expect(res.headers["strict-transport-security"], path).toBeTruthy();
    }
  }, 60_000);

  it("sem a origem do R2: connect-src sem R2 (fecha os envios em vez de abrir)", async () => {
    const port = startNginx("");
    await waitUp(port);
    const site = String((await get(port, "/")).headers["content-security-policy"] ?? "");
    const admin = String((await get(port, "/admin/ficheiros")).headers["content-security-policy"] ?? "");
    expect(directives(site).get("connect-src")).toEqual(["'self'", CF_REPORT]);
    expect(directives(admin).get("connect-src")).toEqual(["'self'"]);
    expect(site + admin).not.toContain("${");
  }, 60_000);
});

// deploy/lib/csp.sh: a origem que o deploy.sh e o init-ssl.sh dão ao Nginx. Só bash e um ficheiro
// temporário: corre em qualquer máquina.
describe("r2_files_origin (deploy/lib/csp.sh)", () => {
  function origin(appEnv: string): { out: string; err: string } {
    const dir = mkdtempSync(join(tmpdir(), "vs-csp-env-"));
    try {
      const file = join(dir, "app.env");
      writeFileSync(file, appEnv);
      const r = spawnSync("bash", ["-c", `. "${join(ROOT, "deploy/lib/csp.sh")}"; r2_files_origin "$1"`, "_", file], { encoding: "utf8" });
      expect(r.status).toBe(0);
      return { out: r.stdout, err: r.stderr };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("tira só esquema e anfitrião, sem imprimir mais nada do ficheiro", () => {
    const r = origin(`APP_URL=https://x\nR2_FILES_ENDPOINT=${R2}/versaostudio-app?x=1\nR2_FILES_ACCESS_KEY_ID=nao-imprimir\n`);
    expect(r.out).toBe(R2);
    expect(r.out + r.err).not.toContain("nao-imprimir");
  });

  it("fora do formato do R2, ou sem a variável: vazio (a CSP fecha os envios)", () => {
    for (const bad of ["http://0123.r2.cloudflarestorage.com", "https://evil.example.com", "https://x.r2.cloudflarestorage.com.evil.com", "https://*.r2.cloudflarestorage.com", "https://X.R2.cloudflarestorage.com; script-src *"]) {
      const r = origin(`R2_FILES_ENDPOINT=${bad}\n`);
      expect(r.out, bad).toBe("");
      expect(r.err, bad).toContain("AVISO");
    }
    expect(origin("APP_URL=https://x\n")).toEqual({ out: "", err: "" });
  });
});

describe.runIf(!RUN)("CSP do Nginx", () => {
  it("precisa de Docker e openssl (corre no CI e no Mac, não dentro da imagem)", () => {
    expect(RUN).toBe(false);
  });
});
