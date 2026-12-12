// O aviso do gateway e a tarefa de reconciliação dos pagamentos no servidor (ADR-046 §3): a rota, o comando
// empacotado (scripts/ops/payments-reconcile.ts → dist/ops/payments-reconcile.mjs), o contentor descartável, o
// script do cron e as verificações. As regras do verificador estão provadas em tests/application e tests/db;
// estes testes prendem as ligações: quem recebe que segredos, quando a tarefa corre e o que conta como alerta.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const withoutComments = (text: string, marker: string) => text.split("\n").filter((l) => !l.trimStart().startsWith(marker));
const compose = read("docker-compose.yml");
const ops = read("scripts/ops/payments-reconcile.ts");
const shell = read("deploy/payments-reconcile.sh");
const shellCode = withoutComments(shell, "#");
const route = read("src/app/api/payments/appypay/webhook/route.ts");
const routeCode = withoutComments(route, "//").join("\n");

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  // Sem os comentários: os do serviço seguinte vêm colados ao fim deste.
  return lines.slice(start, end === -1 ? undefined : end).filter((l) => !l.trimStart().startsWith("#")).join("\n");
}

describe("src/app/api/payments/appypay/webhook/route.ts", () => {
  it("entrega tudo ao caso de uso: o cabeçalho secreto pelo nome do código e o corpo só lido lá dentro", () => {
    expect(routeCode).toContain("receiveGatewayNotice(deps, { secret: request.headers.get(GATEWAY_NOTICE_HEADER), ip, body: () => request.text() })");
    // Fora do caso de uso a rota não lê o corpo: quem não traz o cabeçalho certo não obriga o servidor a lê-lo.
    expect(routeCode.match(/request\.(text|json|arrayBuffer|formData|body)\b/g)).toEqual(["request.text"]);
    expect(routeCode).toContain("return reply(noticeHttpStatus(result)");
  });

  it("com os pagamentos desligados recusa tudo; um corpo declarado grande demais nem chega a ser lido", () => {
    expect(routeCode).toContain("if (deps === null) return reply(401);");
    expect(routeCode).toContain("if (!Number.isFinite(declared) || declared > NOTICE_MAX_BYTES) return reply(413);");
    expect(routeCode.indexOf("return reply(413)")).toBeLessThan(routeCode.indexOf("receiveGatewayNotice(deps"));
  });

  it("o endereço vem só do Nginx, e os registos não levam o corpo nem o cabeçalho", () => {
    expect(routeCode).toContain('const ip = request.headers.get("x-real-ip");');
    expect(routeCode).not.toMatch(/x-forwarded-for/i);
    for (const line of routeCode.split("\n").filter((l) => /console\./.test(l))) {
      expect(line).not.toMatch(/body|secret|headers|merchant|payload|error\.message/i);
    }
    // A resposta é igual para todos os desfechos com o mesmo código: só diz se foi recebido.
    expect(routeCode).toContain("Response.json({ received: status === 200 }");
    expect(routeCode).toContain('"Cache-Control": "no-store"');
    expect(routeCode).toContain("return reply(503);");
  });

  it("fica fora do middleware da sessão: quem chama é o gateway", () => {
    const matcher = /matcher: \[([^\]]*)\]/.exec(read("src/proxy.ts"))?.[1] ?? "";
    expect(matcher).not.toBe("");
    expect(matcher).not.toMatch(/api|payments/);
  });
});

describe("scripts/ops/payments-reconcile.ts", () => {
  it("entrega os pagamentos por confirmar ao verificador único, com o gateway escolhido pelas regras da app", () => {
    expect(ops).toContain("const env = parsePaymentsToolsEnv(process.env);");
    expect(ops).toContain("const gateway = taskGatewayFor(env);");
    expect(ops).toMatch(/await reconcileAwaitingPayments\(\{\n\s+store: new PrismaPaymentsStore\(\), gateway, alerts: new AuditPaymentAlerts\(\)/);
    expect(ops).not.toMatch(/new (AppyPayGateway|FakePaymentGateway)\(/);
    expect(ops).not.toMatch(/capturePayment|closePayment|attachReference|\$executeRaw|\.update\(/);
  });

  it("com os pagamentos desligados sai com 3 antes de abrir a base", () => {
    expect(ops.indexOf("process.exit(3)")).toBeGreaterThan(-1);
    expect(ops.indexOf("process.exit(3)")).toBeLessThan(ops.indexOf("setDatabaseUrl("));
  });

  it("gateway sem resposta é saída 4; alertas, erros ou consultas falhadas são saída 1; só tudo verificado é 0", () => {
    expect(ops).toContain("const gatewayDown = summary.stoppedEarly || (summary.unavailable > 0 && summary.checked === 0);");
    expect(ops).toContain("process.exit(gatewayDown ? 4 : summary.alerts + summary.errors + summary.unavailable + receiptTrouble > 0 ? 1 : 0);");
    expect(ops).toContain("process.exit(2);");
  });

  it("depois da verificação envia os comprovativos da fila (D6), mesmo com o gateway em baixo; sem e-mail ficam na fila", () => {
    expect(ops).toContain("const receipts = await sendPaymentReceipts({ queue: new PrismaReceiptQueue(), mailer });");
    expect(ops.indexOf("sendPaymentReceipts(")).toBeGreaterThan(ops.indexOf("reconcileAwaitingPayments("));
    expect(ops.indexOf("sendPaymentReceipts(")).toBeLessThan(ops.indexOf("const gatewayDown"));
    expect(ops).toMatch(/env\.RESEND_API_KEY && env\.EMAIL_FROM\n\s+\? new ResendReceiptMailer\(new ResendEmailSender\(\{ apiKey: env\.RESEND_API_KEY, from: env\.EMAIL_FROM \}\)\)\n\s+: disabledReceiptMailer;/);
    expect(ops).toContain("receiptTrouble = receipts.retrying + receipts.failed + receipts.waitingForEmail;");
  });

  it("imprime só contagens: nada de identificadores, referências ou valores", () => {
    for (const line of ops.split("\n").filter((l) => /console\.|stderr\.write/.test(l))) {
      expect(line).not.toMatch(/merchantRef|paymentId|reference|APPYPAY|DATABASE_URL|env\./);
    }
  });

  it("entra no empacotamento dos comandos de operação", () => {
    expect(JSON.parse(read("package.json")).scripts["build:ops"]).toMatch(/ scripts\/ops\/payments-reconcile\.ts /);
  });
});

describe("docker-compose.yml: payments-tools", () => {
  const tools = service("payments-tools");

  it("recebe só a ligação da app à base, os três valores da consulta e a chave do e-mail, por ficheiro", () => {
    expect(tools).toContain("secrets: [database_url_app, appypay_client_id, appypay_client_secret, appypay_reference_key, resend_api_key]");
    expect(tools).toContain("RESEND_API_KEY_FILE: /run/secrets/resend_api_key");
    expect(tools).toContain("DATABASE_URL_FILE: /run/secrets/database_url_app");
    for (const [name, file] of [["APPYPAY_CLIENT_ID", "appypay_client_id"], ["APPYPAY_CLIENT_SECRET", "appypay_client_secret"], ["APPYPAY_REFERENCE_KEY", "appypay_reference_key"]]) {
      expect(tools).toContain(`${name}_FILE: /run/secrets/${file}`);
    }
    // Não atende avisos, não tem sessões e não usa o Redis.
    expect(tools).not.toMatch(/webhook|better_auth|migration|r2_|turnstile|REDIS/i);
  });

  it("é um contentor descartável da imagem das tarefas, com o disco só de leitura e sem ganhar privilégios", () => {
    expect(tools).toContain("image: versaostudio-migrate:${APP_TAG:?defina APP_TAG}");
    expect(tools).toContain("profiles: [tools]");
    expect(tools).toContain('command: ["node", "dist/ops/payments-reconcile.mjs"]');
    expect(tools).toContain("read_only: true");
    expect(tools).toContain("security_opt: [no-new-privileges:true]");
    expect(tools).toContain("networks: [internal, edge]");
    expect(tools).not.toMatch(/restart:|ports:/);
  });
});

describe("deploy/payments-reconcile.sh", () => {
  it("com os pagamentos desligados sai logo, sem arrancar nada", () => {
    const off = shellCode.findIndex((l) => l === `grep -qx 'PAYMENTS_GATEWAY=appypay' "$SHARED_DIR/app.env" 2>/dev/null || exit 0`);
    expect(off).toBeGreaterThan(-1);
    expect(off).toBeLessThan(shellCode.findIndex((l) => /docker compose/.test(l)));
    expect(off).toBeLessThan(shellCode.findIndex((l) => /flock/.test(l)));
  });

  it("nunca corre duas vezes ao mesmo tempo, e não passa dos 4 minutos", () => {
    expect(shell).toMatch(/exec 9> "\$SHARED_DIR\/\.payments-reconcile\.lock"\nflock -n 9 \|\| \{ echo "[^"]*"; exit 0; \}/);
    expect(shell).toContain('APP_TAG="$TAG" timeout 240 docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T payments-tools </dev/null 9>&-');
  });

  it("só a verificação concluída actualiza a data; o gateway em baixo deixa-a parada, para o monitor avisar", () => {
    const cases = shell.slice(shell.indexOf('case "$rc" in'), shell.indexOf("esac"));
    expect(cases).toMatch(/\n {2}0\) now > "\$SHARED_DIR\/last_payments_reconcile" ;;/);
    expect(cases).toMatch(/\n {2}1\) now > "\$SHARED_DIR\/last_payments_reconcile"\n\s+echo "\$\(now\) AVISO pagamentos: [^"]*" >> "\$ALERTS" ;;/);
    const down = /\n {2}4\) ([^\n]*) ;;/.exec(cases)?.[1] ?? "";
    expect(down).toMatch(/^echo "/);
    expect(down).not.toMatch(/ALERTS|last_payments_reconcile/);
    expect(cases).toMatch(/\n {2}\*\) echo "\$\(now\) CRITICO reconciliação dos pagamentos falhou \(saída \$rc\)" >> "\$ALERTS" ;;/);
    expect(cases.match(/last_payments_reconcile/g)).toHaveLength(2);
    expect(shellCode.at(-2)).toBe('exit "$rc"');
  });

  it("tem sintaxe válida e é executável", () => {
    expect(spawnSync("bash", ["-n", join(ROOT, "deploy/payments-reconcile.sh")]).status).toBe(0);
    expect(statSync(join(ROOT, "deploy/payments-reconcile.sh")).mode & 0o111).toBe(0o111);
  });
});

describe("cron, verificação e monitor", () => {
  const apply = read("deploy/system/apply.sh");
  const verify = read("deploy/checks/verify.sh");
  const monitor = read("deploy/monitor.sh");

  it("o cron corre a tarefa de 5 em 5 minutos, com o registo na pasta que o logrotate roda", () => {
    expect(apply).toContain("*/5 * * * * $APP_DIR/deploy/payments-reconcile.sh >> /opt/versaostudio/monitoring/payments-reconcile.log 2>&1\n");
    expect(read("deploy/system/logrotate-versaostudio")).toContain("/opt/versaostudio/monitoring/*.log");
    expect(verify).toMatch(/grep -cE '[^']*\|payments-reconcile\.sh\|[^']*'\)" "7"/);
  });

  it("o verify.sh confere os segredos da tarefa e que o aviso recusa quem não traz o cabeçalho", () => {
    expect(verify).toContain('ok "payments-tools: só a base, os valores da consulta e a chave do e-mail" "$PAYTOOLS" "appypay_client_id,appypay_client_secret,appypay_reference_key,database_url_app,resend_api_key"');
    const check = verify.split("\n").find((l) => l.includes("/api/payments/appypay/webhook")) ?? "";
    expect(check).toMatch(/^ok "aviso do gateway sem o cabeçalho secreto → 401" "\$\(curl -s -o \/dev\/null -w '%\{http_code\}' -X POST -H 'content-type: application\/json' -d '\{\}' "https:\/\/[^"]*\/api\/payments\/appypay\/webhook"\)" "401"$/);
    // A verificação não conhece o valor secreto: manda um só cabeçalho, o do tipo do corpo.
    expect(check.match(/ -H /g)).toHaveLength(1);
    expect(verify).not.toMatch(/x-webhook-secret/i);
  });

  it("com os pagamentos ligados, o verify.sh e o monitor avisam se a verificação parar", () => {
    expect(verify).toMatch(/if \[ "\$APPYPAY_SET:\$PAYMENTS_LINE" = "4:appypay" \]; then\n\s+PAYREC="[^\n]*last_payments_reconcile[^\n]*\n\s+ok "pagamentos por confirmar verificados há menos de 15 min"/);
    expect(monitor).toMatch(/if grep -qx 'PAYMENTS_GATEWAY=appypay' "\$BASE\/shared\/app\.env" 2>\/dev\/null; then\n[^\n]*last_payments_reconcile[^\n]*\n[^\n]*\n\s+\[ "\$pay_min" -ge 20 \] && alert "CRITICO pagamentos por confirmar sem verificação há \$\{pay_min\} min/);
  });

  it("os scripts alterados têm sintaxe válida", () => {
    for (const path of ["deploy/system/apply.sh", "deploy/checks/verify.sh", "deploy/monitor.sh"]) {
      expect(spawnSync("bash", ["-n", join(ROOT, path)]).status, path).toBe(0);
    }
  });
});
