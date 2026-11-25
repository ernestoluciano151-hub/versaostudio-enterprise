// Fase 8 (ADR-022): invariantes da configuração do antivírus, dos serviços clamav e file-scanner no
// docker-compose.yml e do deploy. Cada uma tem um porquê no comentário; mudar uma sem rever o ADR
// parte este teste.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLAMD_ARCHIVE_LIMITS, SCAN_MAX_BYTES } from "@/domain/storage/scan";
import { TEST_CLAMD_LIMITS } from "../clamd-test-limits";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const clamd = read("deploy/clamav/clamd.conf");
const freshclam = read("deploy/clamav/freshclam.conf");
const compose = read("docker-compose.yml");
const deploy = read("deploy/deploy.sh");
const setupSecrets = read("deploy/setup-secrets.sh");
const scannerLogin = read("deploy/postgres/scanner-login.sh");
const verify = read("deploy/checks/verify.sh");
const configureScanner = read("deploy/configure-r2-scanner.sh");

/** Directivas activas (sem comentários): nome → valor. */
function directives(conf: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of conf.split("\n")) {
    const m = /^([A-Za-z]+)\s+(.+?)\s*$/.exec(line);
    if (m) map.set(m[1]!, m[2]!);
  }
  return map;
}

/** «2000M» → bytes (o clamd usa K e M em base 1024). */
function bytes(value: string): bigint {
  const m = /^(\d+)([KM]?)$/.exec(value);
  if (!m) throw new Error(`tamanho inválido: ${value}`);
  return BigInt(m[1]!) * (m[2] === "M" ? 1024n * 1024n : m[2] === "K" ? 1024n : 1n);
}

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `serviço ${name}`).toBeGreaterThan(0);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).filter((l) => !l.trimStart().startsWith("#")).join("\n");
}

describe("clamd.conf", () => {
  const d = directives(clamd);

  it("o stream e o ficheiro aceitam o máximo verificado (SCAN_MAX_BYTES), e a análise o conteúdo dele", () => {
    // Abaixo disto, um ficheiro dentro do limite seria cortado e voltava à fila até ERROR.
    expect(bytes(d.get("StreamMaxLength")!)).toBeGreaterThanOrEqual(SCAN_MAX_BYTES);
    expect(bytes(d.get("MaxFileSize")!)).toBeGreaterThanOrEqual(SCAN_MAX_BYTES);
    expect(bytes(d.get("MaxScanSize")!)).toBeGreaterThanOrEqual(SCAN_MAX_BYTES);
  });

  it("MaxFileSize ≥ MaxScanSize, em produção e nos testes: um ficheiro grande dentro de um ZIP dá alerta, nunca «OK»", () => {
    // Com MaxFileSize < MaxScanSize, um membro de um ZIP entre os dois era cortado sem alerta (20/11).
    expect(bytes(d.get("MaxFileSize")!)).toBeGreaterThanOrEqual(bytes(d.get("MaxScanSize")!));
    expect(bytes(TEST_CLAMD_LIMITS.MaxFileSize)).toBeGreaterThanOrEqual(bytes(TEST_CLAMD_LIMITS.MaxScanSize));
  });

  it("ADR-026: o verificador aplica os mesmos limites que o clamd.conf ao que o clamd não abre", () => {
    // Mudar um limite no clamd.conf sem mudar CLAMD_ARCHIVE_LIMITS deixaria os dois a decidir diferente.
    expect(BigInt(CLAMD_ARCHIVE_LIMITS.maxFileBytes)).toBe(bytes(d.get("MaxFileSize")!));
    expect(BigInt(CLAMD_ARCHIVE_LIMITS.maxScanBytes)).toBe(bytes(d.get("MaxScanSize")!));
    expect(String(CLAMD_ARCHIVE_LIMITS.maxFiles)).toBe(d.get("MaxFiles"));
    expect(String(CLAMD_ARCHIVE_LIMITS.maxDepth)).toBe(d.get("MaxRecursion"));
  });

  it("o que passa os limites é um alerta (BLOCKED), não um ficheiro limpo", () => {
    expect(d.get("AlertExceedsMax")).toBe("yes");
    expect(d.get("HeuristicAlerts")).toBe("yes");
  });

  it("memória: sem segunda base em memória ao recarregar; temporários fora da RAM, no volume /scantmp", () => {
    expect(d.get("ConcurrentDatabaseReload")).toBe("no");
    expect(d.get("TemporaryDirectory")).toBe("/scantmp");
    expect(d.get("LeaveTemporaryFiles") ?? "no").toBe("no");
  });

  it("registos só no stdout do contentor (sem LogFile), sem os ficheiros limpos", () => {
    expect(d.has("LogFile")).toBe(false);
    expect(d.get("LogClean")).toBe("no");
    expect(d.get("Foreground")).toBe("yes");
  });

  it("corre como clamav e escuta na 3310 (só na rede interna «scan»; nenhuma porta publicada)", () => {
    expect(d.get("User")).toBe("clamav");
    expect(d.get("TCPSocket")).toBe("3310");
  });
});

describe("freshclam.conf", () => {
  const d = directives(freshclam);
  it("assinaturas oficiais (D1), 12 verificações por dia, sem carregar a base outra vez para testar", () => {
    expect(d.get("DatabaseMirror")).toBe("database.clamav.net");
    expect(d.has("PrivateMirror")).toBe(false);
    expect(d.get("Checks")).toBe("12");
    // TestDatabases yes carregava a base inteira no freshclam (~1 GB a mais) a cada actualização.
    expect(d.get("TestDatabases")).toBe("no");
    expect(d.get("NotifyClamd")).toBe("/etc/clamav/clamd.conf");
  });
});

describe("docker-compose.yml", () => {
  const clamav = service("clamav");
  const scanner = service("file-scanner");

  it("a imagem do ClamAV está fixa por digest (os testes da base lêem-na daqui: tests/db/global-setup.ts)", () => {
    const image = /image: (\S+)/.exec(clamav)![1]!;
    expect(image).toMatch(/^clamav\/clamav:[\w.-]+@sha256:[0-9a-f]{64}$/);
  });

  it("nenhum dos dois publica portas; o clamd só está na rede interna «scan» (e na de actualizações)", () => {
    for (const s of [clamav, scanner]) expect(s).not.toMatch(/\n {4}ports:/);
    expect(clamav).toContain("networks: [scan, clamav_updates]");
    expect(compose).toMatch(/\n {2}scan:\n {4}internal: true\n/);
  });

  it("ClamAV: configuração só de leitura, volumes da base e dos temporários, memória limitada, capacidades mínimas", () => {
    expect(clamav).toContain("./deploy/clamav/clamd.conf:/etc/clamav/clamd.conf:ro");
    expect(clamav).toContain("./deploy/clamav/freshclam.conf:/etc/clamav/freshclam.conf:ro");
    expect(clamav).toContain("clamav_db:/var/lib/clamav");
    expect(clamav).toContain("clamav_tmp:/scantmp");
    expect(clamav).toMatch(/mem_limit: \$\{CLAMAV_MEM_LIMIT:-1750m\}/);
    expect(clamav).toContain("cap_drop: [ALL]");
    expect(clamav).toContain("cap_add: [CHOWN, DAC_OVERRIDE, FOWNER, SETUID, SETGID]");
    expect(clamav).toContain("no-new-privileges:true");
    // O arranque esvazia os temporários de um clamd interrompido.
    expect(clamav).toContain("find /scantmp -mindepth 1 -delete && exec /init");
  });

  it("verificador: só a ligação do papel versaostudio_scanner e o token dele, só de leitura; contentor fechado", () => {
    expect(scanner).toContain("secrets: [database_url_scanner, r2_scanner_secret_access_key]");
    // Ajuste à fase 8 (20/11): nunca o token da aplicação, que escreve.
    expect(scanner).toContain("R2_FILES_ACCESS_KEY_ID: ${R2_SCANNER_ACCESS_KEY_ID:-}");
    expect(scanner).toContain("R2_FILES_SECRET_ACCESS_KEY_FILE: /run/secrets/r2_scanner_secret_access_key");
    expect(scanner).not.toContain("r2_files_secret_access_key");
    expect(compose).toMatch(/\n {2}r2_scanner_secret_access_key:\n {4}file: \$\{SECRETS_DIR\}\/r2_scanner_secret_access_key/);
    expect(scanner).toContain("DATABASE_URL_FILE: /run/secrets/database_url_scanner");
    expect(scanner).not.toMatch(/database_url_app|better_auth_secret|migration_database_url|resend_api_key/);
    expect(scanner).toContain('command: ["node", "dist/ops/file-scanner.mjs"]');
    expect(scanner).toContain("read_only: true");
    expect(scanner).toContain("tmpfs: [/tmp]");
    expect(scanner).toContain("cap_drop: [ALL]");
    expect(scanner).toContain("mem_limit: 256m");
    expect(scanner).toMatch(/healthcheck:\n {6}test: \["CMD", "node", "-e", ".*\/tmp\/heartbeat.*"\]/);
    expect(scanner).toContain("tag: versaostudio-file-scanner");
    expect(compose).toMatch(/\n {2}database_url_scanner:\n {4}file: \$\{SECRETS_DIR\}\/database_url_scanner/);
  });
});

describe("deploy", () => {
  const lines = deploy.split("\n");
  const at = (pattern: RegExp) => lines.findIndex((l) => pattern.test(l));

  it("exige os segredos do verificador antes de construir, e o setup-secrets cria-os", () => {
    expect(deploy).toMatch(/for f in [^\n]*pg_scanner_password database_url_scanner/);
    expect(at(/for f in [^\n]*pg_scanner_password/)).toBeLessThan(at(/docker build --target runtime/));
    expect(setupSecrets).toContain("put pg_scanner_password");
    expect(setupSecrets).toContain("put database_url_scanner");
  });

  it("activa o login do verificador depois das migrações e dos privilégios, com o ficheiro do segredo (nunca o valor)", () => {
    const login = at(/\/scanner-login\.sh" "\$SECRETS_DIR\/pg_scanner_password"/);
    expect(login).toBeGreaterThan(at(/compose --profile tools run --rm -T migrate/));
    expect(login).toBeGreaterThan(at(/app-privileges\.sql"$/));
  });

  it("sobe o ClamAV e o verificador só depois de a app nova estar saudável", () => {
    const healthyCheck = at(/^if ! healthy; then/);
    expect(at(/compose up -d clamav$/)).toBeGreaterThan(healthyCheck);
    expect(at(/compose up -d --no-deps file-scanner$/)).toBeGreaterThan(healthyCheck);
  });

  it("scanner-login.sh: a palavra-passe segue pelo stdin do psql, numa sessão sem registo de instruções", () => {
    expect(scannerLogin).toContain("SET log_statement = 'none'");
    expect(scannerLogin).toContain("SET log_min_duration_statement = -1");
    expect(scannerLogin).toContain("SET log_min_error_statement = panic");
    expect(scannerLogin).toMatch(/\} \| docker compose [^\n]*exec -T postgres/);
    expect(scannerLogin).not.toMatch(/psql[^\n]*-c/);
    expect(scannerLogin).toContain("unset pw");
  });

  it("rollback: os scripts da base vêm das migrações aplicadas (deploy/lib/db-scripts.sh), nunca do código instalado", () => {
    // A biblioteca é lida antes do checkout (o código anterior não a tem).
    expect(at(/^\. "\$APP_DIR\/deploy\/lib\/db-scripts\.sh"$/)).toBeGreaterThan(-1);
    expect(at(/^\. "\$APP_DIR\/deploy\/lib\/db-scripts\.sh"$/)).toBeLessThan(at(/^git checkout --quiet --detach "\$SHA"$/));
    // Os dois scripts saem da pasta escolhida, depois das migrações; a cópia só se guarda depois de os dois correrem.
    const choose = at(/DB_SCRIPTS="\$\(db_scripts_dir "\$APP_DIR" "\$SHARED_DIR\/db-scripts"/);
    expect(choose).toBeGreaterThan(at(/compose --profile tools run --rm -T migrate/));
    expect(at(/< "\$DB_SCRIPTS\/app-privileges\.sql"$/)).toBeGreaterThan(choose);
    expect(at(/"\$DB_SCRIPTS\/scanner-login\.sh" "\$SECRETS_DIR\/pg_scanner_password"/)).toBeGreaterThan(choose);
    expect(at(/^db_scripts_save "\$DB_SCRIPTS"/)).toBeGreaterThan(at(/"\$DB_SCRIPTS\/scanner-login\.sh"/));
    expect(at(/^db_scripts_save "\$DB_SCRIPTS"/)).toBeLessThan(at(/^log "Aplicação"$/));
    expect(deploy).not.toMatch(/\$APP_DIR\/deploy\/postgres\/(app-privileges\.sql|scanner-login\.sh)/);
    // Um rollback para antes da fase 8 não pára no antivírus: a versão anterior não define os serviços.
    expect(deploy).toContain('if APP_TAG="$TAG" compose config --services | grep -qx file-scanner; then');
  });

  it("o verificador, a verificação do clamd e a prova do token vão na imagem (build:ops)", () => {
    const build = JSON.parse(read("package.json")).scripts["build:ops"] as string;
    expect(build).toContain("scripts/ops/file-scanner.ts");
    expect(build).toContain("scripts/ops/clamd-check.ts");
    expect(build).toContain("scripts/ops/r2-token-check.ts");
  });

  it("token só de leitura do verificador: exigido antes de construir, criado vazio pelo setup-secrets, provado pelo verify.sh", () => {
    expect(deploy).toMatch(/for f in [^\n]*r2_scanner_secret_access_key; do/);
    expect(at(/die "falta o token só de leitura do R2 do verificador/)).toBeLessThan(at(/docker build --target runtime/));
    expect(setupSecrets).toContain(`printf '' | put r2_scanner_secret_access_key "$APP_GID" 440`);
    expect(verify).toContain("C exec -T file-scanner node dist/ops/r2-token-check.mjs");
    expect(verify).toMatch(/ok "verificador: token do R2 só de leitura" +"\$TOKEN_RC" "0"/);
    expect(verify).toContain(`ok "file-scanner monta só os seus segredos"   "$(mounts file-scanner)" "database_url_scanner,r2_scanner_secret_access_key,"`);
  });

  it("configure-r2-scanner.sh: lê o token escondido (nunca da linha de comandos), recusa o da aplicação e repõe o anterior se a prova falhar", () => {
    expect(configureScanner).toContain('read -rsp "Access Key ID');
    expect(configureScanner).toContain('read -rsp "Secret Access Key');
    expect(configureScanner).not.toMatch(/\$\{?2\b/);
    expect(configureScanner).toContain('die "esse é o token da aplicação');
    expect(configureScanner).toContain('die "essa é a chave da aplicação');
    expect(configureScanner).toContain("unset SECRET");
    expect(configureScanner).toMatch(/if recreate_scanner && prove; then[\s\S]*sudo mv "\$OLD_KEY" "\$FILE"/);
    expect(configureScanner).not.toMatch(/echo "\$(SECRET|KEY_ID)"|printf '%s\\n' "\$KEY_ID"/);
  });
});

describe("verify.sh: protecção da VPS (ST-8.4)", () => {
  // Produção, 20/11: o tamanho da camada («docker ps --size») nunca é 0B, porque o Docker cria lá os
  // pontos de montagem dos segredos (ficheiros vazios em /run/secrets, ~12 kB). Conta-se o «docker
  // diff» sem esses pontos, e só esses.
  const ignore = new RegExp(/WRITABLE_IGNORE='([^']+)'/.exec(verify)?.[1] ?? "^$");
  const counted = (diff: string[]) => diff.filter((l) => !ignore.test(l));

  it("os pontos de montagem dos segredos não contam (docker diff real da app e do verificador)", () => {
    const app = ["C /run", "A /run/secrets", "A /run/secrets/database_url_app", "A /run/secrets/r2_files_secret_access_key",
      "A /run/secrets/resend_api_key", "A /run/secrets/turnstile_secret_key", "A /run/secrets/better_auth_secret"];
    const scanner = ["C /run", "A /run/secrets", "A /run/secrets/r2_files_secret_access_key", "A /run/secrets/database_url_scanner"];
    expect(counted(app)).toEqual([]);
    expect(counted(scanner)).toEqual([]);
  });

  it("qualquer outro ficheiro conta, também dentro de /run", () => {
    const writes = ["A /app/upload.bin", "C /app", "A /run/secrets/x/y", "A /run/other", "D /run/secrets/database_url_app",
      "C /run/secrets/database_url_app/../x"];
    expect(counted(writes)).toEqual(writes);
  });

  it("um contentor em falta não passa por vazio, e os dois têm de ser só de leitura", () => {
    expect(verify).toContain('|| { echo "sem contentor"; return; }');
    expect(verify).toMatch(/ok "app e verificador: camada gravável vazia" "\$\(writable app\)\/\$\(writable file-scanner\)" "0\/0"/);
    expect(verify).toContain("{{.HostConfig.ReadonlyRootfs}}");
    expect(verify).not.toMatch(/docker ps --size/);
  });
});
