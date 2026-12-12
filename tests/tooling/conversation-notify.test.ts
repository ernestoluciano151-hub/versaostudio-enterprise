// A tarefa dos avisos por e-mail das conversas no servidor (ADR-048 §3.6): o comando empacotado
// (scripts/ops/conversation-notify.ts → dist/ops/conversation-notify.mjs), o contentor descartável, o script do cron, o
// monitor e as verificações. As regras dos e-mails estão provadas em tests/domain, tests/application e tests/db; estes
// testes prendem as ligações: quem recebe que segredos, quando a tarefa corre e o que conta como alerta.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const compose = read("docker-compose.yml");
const ops = read("scripts/ops/conversation-notify.ts");
const shell = read("deploy/conversation-notify.sh");

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).filter((l) => !l.trimStart().startsWith("#")).join("\n");
}

describe("scripts/ops/conversation-notify.ts", () => {
  it("lê a configuração própria da tarefa e só envia com a chave e o remetente do e-mail", () => {
    expect(ops).toContain("parseConversationToolsEnv(process.env)");
    expect(ops).toContain("env.RESEND_API_KEY && env.EMAIL_FROM");
    expect(ops).toContain(": disabledConversationMailer;");
    expect(ops).toContain("new PrismaConversationEmailStore(env.APP_URL)");
  });

  it("o resumo tem só contagens; falhas e recusas dão saída 1, a tarefa partida dá 2", () => {
    const log = ops.slice(ops.indexOf("console.log("), ops.indexOf("await prisma.$disconnect()"));
    expect(log).not.toMatch(/email|\.name|body|link/i);
    expect(ops).toContain("process.exit(s.failed + s.refused + s.errors > 0 ? 1 : 0);");
    expect(ops).toContain("process.exit(2);");
  });

  it("entra no empacotamento dos comandos de operação", () => {
    expect(JSON.parse(read("package.json")).scripts["build:ops"]).toMatch(/ scripts\/ops\/conversation-notify\.ts /);
  });
});

describe("docker-compose.yml: conversation-tools", () => {
  const tools = service("conversation-tools");

  it("recebe só a ligação da app à base e a chave do e-mail, por ficheiro", () => {
    expect(tools).toContain("secrets: [database_url_app, resend_api_key]");
    expect(tools).toContain("DATABASE_URL_FILE: /run/secrets/database_url_app");
    expect(tools).toContain("RESEND_API_KEY_FILE: /run/secrets/resend_api_key");
    expect(tools).not.toMatch(/better_auth|appypay|migration|r2_|turnstile|REDIS/i);
  });

  it("é um contentor descartável da imagem das tarefas, com o disco só de leitura e sem ganhar privilégios", () => {
    expect(tools).toContain("image: versaostudio-migrate:${APP_TAG:?defina APP_TAG}");
    expect(tools).toContain("profiles: [tools]");
    expect(tools).toContain('command: ["node", "dist/ops/conversation-notify.mjs"]');
    expect(tools).toContain("read_only: true");
    expect(tools).toContain("security_opt: [no-new-privileges:true]");
    expect(tools).toContain("networks: [internal, edge]");
    expect(tools).not.toMatch(/restart:|ports:/);
  });
});

describe("deploy/conversation-notify.sh", () => {
  it("nunca corre duas vezes ao mesmo tempo, e não passa dos 4 minutos", () => {
    expect(shell).toMatch(/exec 9> "\$SHARED_DIR\/\.conversation-notify\.lock"\nflock -n 9 \|\| \{ echo "[^"]*"; exit 0; \}/);
    expect(shell).toContain('APP_TAG="$TAG" timeout 240 docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T conversation-tools </dev/null 9>&-');
  });

  it("só uma execução que chegou ao fim actualiza a data; falhas de envio avisam, a tarefa partida é crítica", () => {
    const cases = shell.slice(shell.indexOf('case "$rc" in'), shell.indexOf("esac"));
    expect(cases).toMatch(/\n {2}0\) now > "\$SHARED_DIR\/last_conversation_notify" ;;/);
    expect(cases).toMatch(/\n {2}1\) now > "\$SHARED_DIR\/last_conversation_notify"\n\s+echo "\$\(now\) AVISO conversas: [^"]*" >> "\$ALERTS" ;;/);
    expect(cases).toMatch(/\n {2}\*\) echo "\$\(now\) CRITICO avisos das conversas falharam \(saída \$rc\)" >> "\$ALERTS" ;;/);
    expect(cases.match(/last_conversation_notify/g)).toHaveLength(2);
  });

  it("tem sintaxe válida e é executável", () => {
    expect(spawnSync("bash", ["-n", join(ROOT, "deploy/conversation-notify.sh")]).status).toBe(0);
    expect(statSync(join(ROOT, "deploy/conversation-notify.sh")).mode & 0o111).toBe(0o111);
  });
});

describe("cron, verificação e monitor", () => {
  const apply = read("deploy/system/apply.sh");
  const verify = read("deploy/checks/verify.sh");
  const monitor = read("deploy/monitor.sh");

  it("o cron corre a tarefa de 5 em 5 minutos, com o registo na pasta que o logrotate roda", () => {
    expect(apply).toContain("*/5 * * * * $APP_DIR/deploy/conversation-notify.sh >> /opt/versaostudio/monitoring/conversation-notify.log 2>&1\n$END");
    expect(read("deploy/system/logrotate-versaostudio")).toContain("/opt/versaostudio/monitoring/*.log");
    expect(verify).toMatch(/grep -cE '[^']*\|conversation-notify\.sh'\)" "7"/);
  });

  it("o verify.sh confere os segredos do contentor, a última execução, a guarda e que o registo só acrescenta", () => {
    expect(verify).toContain('ok "conversation-tools: só a base e a chave do e-mail (ADR-048)" "$CONVTOOLS" "database_url_app,resend_api_key"');
    expect(verify).toMatch(/CONVRUN="[^\n]*last_conversation_notify[^\n]*\nok "avisos das conversas correram há menos de 15 min \(ADR-048\)"/);
    expect(verify).toContain("tgname = 'ClientConversationEmail_guard'");
    expect(verify).toMatch(/^for t in [^\n]*\bClientConversationEmail\b[^\n]*; do$/m);
  });

  it("o monitor avisa se a tarefa parar 20 minutos", () => {
    expect(monitor).toMatch(/conv="[^\n]*last_conversation_notify[^\n]*\n[^\n]*\n\[ "\$conv_min" -ge 20 \] && alert "AVISO avisos das conversas sem correr há \$\{conv_min\} min/);
  });

  it("os scripts alterados têm sintaxe válida", () => {
    for (const path of ["deploy/system/apply.sh", "deploy/checks/verify.sh", "deploy/monitor.sh"]) {
      expect(spawnSync("bash", ["-n", join(ROOT, path)]).status, path).toBe(0);
    }
  });
});
