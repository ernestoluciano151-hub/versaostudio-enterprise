// Os valores da AppyPay no servidor (ADR-046 §3): só por ficheiro, só no contentor da app (e no auth-tools, sem
// Internet), nunca na linha de comando nem no ecrã. O configure-payments.sh não corre fora do servidor; estes
// testes prendem as linhas que importam e correm o pedido de token (deploy/lib/appypay-token.sh) contra um
// servidor HTTP falso em 127.0.0.1. Nenhum valor daqui é uma credencial verdadeira.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GATEWAY_NOTICE_HEADER } from "@/application/billing/receive-gateway-notice";
import { APPYPAY_ENVIRONMENTS } from "@/infra/payments/appypay";
import { FakeAppyPayServer } from "../support/appypay-server";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const compose = read("docker-compose.yml");
const script = read("deploy/configure-payments.sh");
const lib = read("deploy/lib/appypay-token.sh");
const code = script.split("\n").filter((l) => !l.trimStart().startsWith("#"));
const FILES = ["appypay_client_id", "appypay_client_secret", "appypay_reference_key", "appypay_webhook_secret"];
const VARS = ["APPYPAY_CLIENT_ID", "APPYPAY_CLIENT_SECRET", "APPYPAY_REFERENCE_KEY", "APPYPAY_WEBHOOK_SECRET"];

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

describe("docker-compose.yml", () => {
  it("só a app (e o auth-tools, sem Internet) monta os quatro valores, por ficheiro", () => {
    for (const name of ["app", "auth-tools"]) {
      for (const [i, file] of FILES.entries()) {
        expect(service(name), `${name} ${file}`).toContain(`${VARS[i]}_FILE: /run/secrets/${file}`);
        expect(service(name), `${name} ${file}`).toMatch(new RegExp(`secrets: \\[[^\\]]*\\b${file}\\b[^\\]]*\\]`));
      }
    }
    expect(service("auth-tools")).toMatch(/networks: \[internal\]/);
    for (const other of ["postgres", "redis", "migrate", "storage-tools", "nginx", "file-scanner", "indexnow-tools", "clamav"]) {
      expect(service(other), other).not.toContain("appypay");
    }
    for (const [i, file] of FILES.entries()) {
      expect(compose).not.toMatch(new RegExp(`${VARS[i]}:`));
      expect(compose).toContain(`  ${file}:\n    file: \${SECRETS_DIR}/${file}`);
    }
    // O gateway escolhe-se no app.env (sem segredos), nunca fixo no Compose.
    expect(compose).not.toMatch(/^\s*PAYMENTS_GATEWAY:/m);
  });

  it("o setup-secrets.sh cria os quatro ficheiros vazios, o deploy.sh exige-os e recusa os valores no app.env", () => {
    const setup = read("deploy/setup-secrets.sh");
    expect(setup).toMatch(/for f in appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret; do\n {4}printf '' \| put "\$f" "\$APP_GID" 440/);
    const deploy = read("deploy/deploy.sh");
    for (const file of FILES) expect(deploy).toMatch(new RegExp(`for f in [^;]*\\b${file}\\b[^;]*; do\\n {2}sudo test -f`));
    expect(deploy).toMatch(/grep -qE '\^\([^']*\|APPYPAY_\[A-Z_\]\+\)=' "\$SHARED_DIR\/app\.env"/);
  });

  it("o verify.sh confere os ficheiros, o que a app monta, os valores fora do ambiente e a coerência com o app.env", () => {
    const verify = read("deploy/checks/verify.sh");
    for (const file of FILES) {
      expect(verify).toContain(`${file}=root:deploy:440`);
      expect(verify).toMatch(new RegExp(`"\\$\\(mounts app\\)" "[^"]*\\b${file},`));
      expect(verify).toMatch(new RegExp(`for f in better_auth_secret [^;]*\\b${file}\\b[^;]*; do\\n {4}while IFS= read -r line`));
    }
    expect(verify).toMatch(/app\.env sem segredos[^\n]*APPYPAY_\[A-Z_\]\+/);
    expect(verify).toMatch(/ok "pagamentos: valores e gateway juntos[^\n]*"\$APPYPAY_SET:\$PAYMENTS_LINE" "\$\(\[ "\$APPYPAY_SET" = 0 \] && echo '0:' \|\| echo '4:appypay'\)"/);
  });
});

describe("deploy/configure-payments.sh", () => {
  const set = script.slice(script.indexOf("  set)"), script.indexOf("  off)"));

  it("lê os três valores do portal sem os mostrar e confere o formato de cada um", () => {
    for (const name of ["CLIENT_ID", "CLIENT_SECRET", "REFERENCE_KEY"]) {
      expect(code.some((l) => new RegExp(`read -rsp "[^"]*" ${name};`).test(l)), name).toBe(true);
      expect(code.some((l) => new RegExp(`matches "\\$${name}" "\\$[A-Z_]+_RE" \\|\\| die`).test(l)), name).toBe(true);
    }
    expect(code.filter((l) => /\bread\b/.test(l) && !/read -rsp/.test(l))).toEqual([]);
    // O valor do cabeçalho do aviso não se pede a ninguém: é o script que o gera (proposta, §8).
    expect(code.some((l) => /read -rsp "[^"]*" WEBHOOK_SECRET/.test(l))).toBe(false);
  });

  it("o valor do cabeçalho do aviso é gerado pelo script, só num terminal, e cumpre a regra da aplicação", () => {
    const generate = script.slice(script.indexOf("new_webhook_value() {"), script.indexOf("show_webhook() {"));
    expect(generate).toMatch(/^new_webhook_value\(\) \{\n {2}\[ -t 1 \] \|\| die "[^"]*"\n {2}WEBHOOK_SECRET="\$\(openssl rand -hex 32\)"\n {2}matches "\$WEBHOOK_SECRET" "\$WEBHOOK_RE" \|\| die "[^"$]*"\n\}/);
    // 32 bytes em hexadecimal são 64 caracteres: cabem na regra de env.ts.
    expect("0".repeat(64)).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
  });

  it("o «set» mantém o valor que já existe e só gera um quando não há nenhum", () => {
    expect(set).toMatch(/WEBHOOK_SECRET=""\n {4}\[ "\$\(sudo stat -c %s "\$SECRETS_DIR\/appypay_webhook_secret"\)" -gt 0 \] \|\| new_webhook_value\n/);
    expect(set).toMatch(/\[ -z "\$WEBHOOK_SECRET" \] \|\| printf '%s\\n' "\$WEBHOOK_SECRET" \| replace_secret appypay_webhook_secret\n/);
    expect(set.indexOf("new_webhook_value")).toBeLessThan(set.indexOf("\n    check_credentials\n"));
  });

  it("mostra o valor uma única vez, depois de a app arrancar, com o nome do cabeçalho e o endereço da rota", () => {
    const show = script.slice(script.indexOf("show_webhook() {"), script.indexOf("exec 9>"));
    const printed = code.filter((l) => /\$WEBHOOK_SECRET\b/.test(l) && /\b(echo|printf|log|die)\b/.test(l) && !/\| replace_secret |^\s*matches |^\s*if \[ -n /.test(l));
    expect(printed.map((l) => l.trim())).toEqual([`printf '  Valor:      %s\\n' "$WEBHOOK_SECRET"`]);
    expect(show).toContain(`printf '  Valor:      %s\\n' "$WEBHOOK_SECRET"`);
    expect(show).toMatch(/unset WEBHOOK_SECRET\n\}/);
    expect(/^WEBHOOK_HEADER=(.+)$/m.exec(script)?.[1]?.toLowerCase()).toBe(GATEWAY_NOTICE_HEADER);
    expect(/^WEBHOOK_PATH=(.+)$/m.exec(script)?.[1]).toBe("/api/payments/appypay/webhook");
    expect(readdirSync(join(ROOT, "src/app/api/payments/appypay/webhook"))).toContain("route.ts");
    // Só depois de a app ficar saudável com o valor novo; se não ficar, o valor não aparece.
    for (const block of [set, script.slice(script.indexOf("  rotate-webhook)"), script.indexOf("  off)"))]) {
      const shown = block.indexOf("show_webhook");
      expect(shown).toBeGreaterThan(block.indexOf("if recreate_app; then"));
      expect(shown).toBeLessThan(block.indexOf("    else\n"));
    }
    expect(code.filter((l) => /\bshow_webhook\b/.test(l))).toHaveLength(3);
  });

  it("trocar o valor do cabeçalho: só com os pagamentos ligados, e repõe o anterior se a app não arrancar", () => {
    const rotate = script.slice(script.indexOf("  rotate-webhook)"), script.indexOf("  off)"));
    expect(rotate).toMatch(/flock -n 9 \|\| die/);
    expect(rotate).toMatch(/\[ "\$\(filled\):\$\(gateway_line\)" = "4:appypay" \] \|\| die/);
    expect(rotate.indexOf("new_webhook_value")).toBeLessThan(rotate.indexOf("replace_secret"));
    expect(rotate).toMatch(/else\n[\s\S]*sudo mv "\$OLD_DIR\/appypay_webhook_secret" "\$SECRETS_DIR\/appypay_webhook_secret"[\s\S]*recreate_app \|\| die/);
    expect(rotate).not.toMatch(/write_gateway|appypay_client|appypay_reference/);
  });

  it("as regras de formato são as mesmas da aplicação (env.ts)", () => {
    const env = read("src/infra/config/env.ts");
    const rule = (name: string) => new RegExp(`^${name}='([^']+)'$`, "m").exec(script)?.[1];
    expect(rule("ID_RE")).toBe("^[A-Za-z0-9-]{8,64}$");
    expect(rule("KEY_RE")).toBe("^[A-Za-z0-9-]{8,64}$");
    expect(rule("WEBHOOK_RE")).toBe("^[A-Za-z0-9_-]{32,128}$");
    // «!-~» em bytes é o mesmo intervalo que \x21-\x7E.
    expect(rule("SECRET_RE")).toBe("^[!-~]{16,256}$");
    expect("!".charCodeAt(0)).toBe(0x21);
    expect("~".charCodeAt(0)).toBe(0x7e);
    expect(env).toContain("APPYPAY_CLIENT_ID: z.string().regex(/^[A-Za-z0-9-]{8,64}$/)");
    expect(env).toContain("APPYPAY_CLIENT_SECRET: z.string().regex(/^[\\x21-\\x7E]{16,256}$/)");
    expect(env).toContain("APPYPAY_REFERENCE_KEY: z.string().regex(/^[A-Za-z0-9-]{8,64}$/)");
    expect(env).toContain("APPYPAY_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/)");
    expect(code.some((l) => /^matches\(\) \{ local LC_ALL=C; \[\[ "\$1" =~ \$2 \]\]; \}$/.test(l))).toBe(true);
  });

  it("fala só com a AppyPay de produção, com o endereço de token e o resource do código", () => {
    expect(script).toContain(`TOKEN_URL=${APPYPAY_ENVIRONMENTS.production.tokenUrl}\n`);
    expect(script).toContain(`RESOURCE=${APPYPAY_ENVIRONMENTS.production.resource}\n`);
    expect(script).not.toContain(APPYPAY_ENVIRONMENTS.test.resource);
    expect(script).not.toContain("appypaydev");
    expect(code.filter((l) => /write_gateway [^"]/.test(l)).map((l) => l.trim())).toEqual(["write_gateway appypay"]);
  });

  it("nenhum valor vai na linha de comando: o curl lê o identificador e o segredo de ficheiros", () => {
    const curl = [...code, ...lib.split("\n").filter((l) => !l.trimStart().startsWith("#"))].filter((l) => /\bcurl\b/.test(l));
    expect(curl).toHaveLength(1);
    expect(code.some((l) => /\bcurl\b/.test(l))).toBe(false);
    expect(lib).toContain('--data-urlencode "client_id@$id_file"');
    expect(lib).toContain('--data-urlencode "client_secret@$secret_file"');
    expect(lib).not.toMatch(/client_(id|secret)=/);
    // Nenhum programa externo recebe um valor como argumento: só o printf do próprio bash, para um ficheiro ou um tubo.
    // A única excepção é a linha que mostra o valor do cabeçalho do aviso, também com o printf do bash.
    const allowed = /^\s*(matches "\$[A-Z_]+" "\$[A-Z_]+_RE" \|\| die "[^$]*"|(\[ -z "\$WEBHOOK_SECRET" \] \|\| )?printf '%s\\n' "\$[A-Z_]+" \| replace_secret appypay_[a-z_]+|printf '%s' "\$[A-Z_]+" > "\$TMP_DIR\/(id|secret)"|printf ' {2}Valor: {6}%s\\n' "\$WEBHOOK_SECRET"|if \[ -n "\$WEBHOOK_SECRET" \]; then show_webhook; else echo "[^$]*"; fi)$/;
    for (const l of code.filter((l) => /\$(CLIENT_ID|CLIENT_SECRET|REFERENCE_KEY|WEBHOOK_SECRET)\b/.test(l))) expect(allowed.test(l), l).toBe(true);
  });

  it("nunca imprime um valor nem o conteúdo de um ficheiro de segredo", () => {
    for (const l of code.filter((l) => /\b(echo|printf|log|die)\b/.test(l))) {
      if (/\| replace_secret /.test(l) || /> "\$TMP_DIR\//.test(l)) continue;
      // Na linha que confere o formato, o valor vai só para a comparação; o que se imprime é a mensagem.
      const printed = l.replace(/^\s*matches "\$[A-Z_]+" "\$[A-Z_]+_RE" \|\| /, "").replace(/^\s*if \[ -n "\$WEBHOOK_SECRET" \]; then /, "");
      // Os três valores do portal nunca se imprimem. O do cabeçalho do aviso só na linha própria (teste acima).
      expect(printed, l).not.toMatch(/\$(CLIENT_ID|CLIENT_SECRET|REFERENCE_KEY)\b|sudo cat/);
      if (!/^\s*printf ' {2}Valor: /.test(l)) expect(printed, l).not.toMatch(/\$WEBHOOK_SECRET\b/);
    }
    for (const l of code.filter((l) => /sudo cat/.test(l))) expect(l, l).toMatch(/\| tr -d '\\n' > "\$TMP_DIR\/(id|secret)"$/);
    expect(code.some((l) => /compose logs --tail 20 app 2>&1 \| grep -v -i 'secret\\\|key\\\|bearer\\\|token'/.test(l))).toBe(true);
    expect(lib).toMatch(/rm -f "\$out"/);
    expect(lib).not.toMatch(/cat "\$out"|access_token"\]\)|print\(body/);
  });

  it("os ficheiros temporários são só do dono e apagam-se ao sair", () => {
    expect(code).toContain("umask 077");
    expect(code).toContain(`trap '[ -z "$TMP_DIR" ] || rm -rf "$TMP_DIR"' EXIT`);
    expect(script).toMatch(/verdict="\$\(appypay_token_check [^\n]+\)" \|\| status=\$\?\n {2}rm -rf "\$TMP_DIR"/);
  });

  it("confirma o identificador e o segredo na AppyPay antes de mexer nos ficheiros e na app", () => {
    expect(set.indexOf("\n    check_credentials\n")).toBeGreaterThan(-1);
    expect(set.indexOf("\n    check_credentials\n")).toBeLessThan(set.indexOf("replace_secret"));
    expect(set.indexOf("\n    check_credentials\n")).toBeLessThan(set.indexOf("write_gateway"));
    expect(script).toMatch(/1\) die "a AppyPay recusou as credenciais[^"]*Nada mudou/);
    expect(script).toMatch(/\*\) die "a AppyPay não respondeu: nada mudou/);
  });

  it("grava os quatro e liga o gateway de uma vez; se a app não arrancar, repõe tudo", () => {
    for (const file of FILES) expect(set).toMatch(new RegExp(`\\| replace_secret ${file}\\n`));
    expect(set).toMatch(/unset CLIENT_ID CLIENT_SECRET REFERENCE_KEY\n/);
    expect(set).toMatch(/if recreate_app; then[\s\S]*else[\s\S]*sudo mv "\$OLD_DIR\/\$f" "\$SECRETS_DIR\/\$f"[\s\S]*write_gateway "\$OLD_GATEWAY"[\s\S]*recreate_app \|\| die/);
  });

  it("desligar esvazia os quatro e tira o gateway; set e off não correm durante um deploy", () => {
    const off = script.slice(script.indexOf("  off)"));
    expect(off).toMatch(/for f in "\$\{FILES\[@\]\}"; do printf '' \| replace_secret "\$f"; done\n {4}write_gateway ""/);
    expect(set).toMatch(/flock -n 9 \|\| die/);
    expect(off).toMatch(/flock -n 9 \|\| die/);
    expect(script).toMatch(/FILES=\(appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret\)/);
  });

  it("o estado diz ligados, desligados ou incompleta, sem valores", () => {
    const status = script.slice(script.indexOf("  status)"), script.indexOf("  check)"));
    expect(status).toMatch(/4:appypay\) echo "pagamentos: ligados \(AppyPay, produção\)"/);
    expect(status).toMatch(/0:\) echo "pagamentos: desligados"/);
    expect(status).toMatch(/\*\) echo "pagamentos: configuração incompleta[^"]*"; exit 1/);
  });

  it("os scripts têm sintaxe válida", () => {
    for (const path of ["deploy/configure-payments.sh", "deploy/lib/appypay-token.sh"]) {
      expect(spawnSync("bash", ["-n", join(ROOT, path)]).status, path).toBe(0);
    }
  });
});

const hasTools = ["bash", "curl", "python3"].every((t) => spawnSync("bash", ["-c", `command -v ${t}`]).status === 0);

describe.skipIf(!hasTools)("deploy/lib/appypay-token.sh contra um servidor falso", () => {
  const CREDENTIALS = { clientId: "client-id-de-teste", clientSecret: 'Segredo~de "teste" & mais=1 \\ +fim', resource: "resource-de-teste" };
  const tmp = mkdtempSync(join(tmpdir(), "appypay-token-"));
  let server: FakeAppyPayServer;

  beforeEach(async () => {
    server = new FakeAppyPayServer(CREDENTIALS);
    await server.start();
  });
  afterEach(async () => {
    await server.stop();
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  /** Corre a função com os dois valores em ficheiros, como o configure-payments.sh. Sem bloquear o servidor falso. */
  function check(id: string, secret: string, url = server.tokenUrl): Promise<{ status: number | null; out: string; err: string }> {
    writeFileSync(join(tmp, "id"), id, { mode: 0o600 });
    writeFileSync(join(tmp, "secret"), secret, { mode: 0o600 });
    return new Promise((resolve) => {
      const child = spawn("bash", ["-c", `set -euo pipefail; . "${ROOT}deploy/lib/appypay-token.sh"; appypay_token_check "$1" "$2" "$3" "$4"`, "bash", url, CREDENTIALS.resource, join(tmp, "id"), join(tmp, "secret")], {
        env: { PATH: process.env.PATH ?? "", TMPDIR: tmp } as unknown as NodeJS.ProcessEnv,
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      child.on("close", (status) => resolve({ status, out, err }));
    });
  }

  it("credenciais certas: aceite, e o segredo chega inteiro mesmo com caracteres especiais", async () => {
    const r = await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret);
    expect(r).toMatchObject({ status: 0, out: "aceite\n" });
    expect(server.count("token")).toBe(1);
    expect(new URLSearchParams(server.last("token").body).get("client_secret")).toBe(CREDENTIALS.clientSecret);
  });

  it("segredo errado: recusado, só com o código do erro", async () => {
    const r = await check(CREDENTIALS.clientId, "outro-segredo-de-teste-123");
    expect(r).toMatchObject({ status: 1, out: "recusado:AADSTS7000215\n" });
  });

  it("erro sem código AADSTS: só o nome curto do erro", async () => {
    server.next("token", { status: 400, json: { error: "invalid_request", error_description: `pedido de ${CREDENTIALS.clientId} recusado` } });
    expect(await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret)).toMatchObject({ status: 1, out: "recusado:invalid_request\n" });
  });

  it("sem resposta, resposta que não se lê ou 200 sem token: não se sabe", async () => {
    server.next("token", { status: 500, text: "<html>erro</html>" });
    expect(await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret)).toMatchObject({ status: 2, out: "sem-resposta\n" });
    server.next("token", { status: 200, json: { token_type: "Bearer" } });
    expect(await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret)).toMatchObject({ status: 2, out: "sem-resposta\n" });
    await server.stop();
    expect(await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret)).toMatchObject({ status: 2, out: "sem-resposta\n" });
  });

  it("nunca imprime o token, o segredo ou o identificador, e não deixa a resposta em disco", async () => {
    const results = [
      await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret),
      await check(CREDENTIALS.clientId, "outro-segredo-de-teste-123"),
    ];
    server.next("token", { status: 400, json: { error: "invalid_request", error_description: `eco ${CREDENTIALS.clientSecret}` } });
    results.push(await check(CREDENTIALS.clientId, CREDENTIALS.clientSecret));
    const shown = results.map((r) => r.out + r.err).join("\n");
    for (const secret of [CREDENTIALS.clientSecret, CREDENTIALS.clientId, "outro-segredo-de-teste-123", "test-token-", "access_token"]) expect(shown).not.toContain(secret);
    expect(readdirSync(tmp).sort()).toEqual(["id", "secret"]);
  });
});
