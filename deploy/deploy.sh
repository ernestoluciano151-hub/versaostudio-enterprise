#!/usr/bin/env bash
# Deploy repetível com rollback. Corre como o utilizador «deploy», dentro do clone em
# /opt/versaostudio/app:
#
#   deploy/deploy.sh                 # último commit da branch configurada (DEPLOY_BRANCH)
#   deploy/deploy.sh <commit|tag>    # uma versão concreta (também serve para voltar atrás)
#
# Passos: fetch (SSH, Deploy Key só de leitura) → branch validada → validação das migrações →
# imagens com testes obrigatórios (sem testes aprovados não há imagem e o deploy pára aqui, antes
# de tocar na base) → cópia de segurança → migrações → nova app → health check → rollback
# automático se falhar.
#
# Regras (ADR-011, master prompt §4.4):
#   - migrações destrutivas (DROP, TRUNCATE, DELETE, mudança de tipo) param o deploy, salvo
#     ALLOW_DESTRUCTIVE_MIGRATION=1 explícito;
#   - nunca apaga volumes;
#   - as migrações não são revertidas no rollback (só avançam). Por isso cada migração tem de ser
#     compatível com a versão anterior da aplicação (acrescentar antes de remover).
set -euo pipefail

# Todo o script fica dentro de { ... exit; }: o bash lê o bloco inteiro antes de executar. Sem isto,
# o `git checkout` abaixo substitui este ficheiro a meio e o bash continua a ler o ficheiro novo a
# partir da posição antiga, executando linhas fora de contexto (aconteceu no 4.º deploy na VPS).
{

BASE_DIR="/opt/versaostudio"
APP_DIR="$BASE_DIR/app"
SHARED_DIR="$BASE_DIR/shared"
# A branch vem do ambiente ou de shared/compose.env (DEPLOY_BRANCH=...), para um deploy sem
# argumentos nunca instalar por engano outra branch (ex.: main com código e migrações antigas).
DEPLOY_BRANCH="${DEPLOY_BRANCH:-$(grep -E '^DEPLOY_BRANCH=' "$SHARED_DIR/compose.env" 2>/dev/null | cut -d= -f2- || true)}"
# Sem valor por omissão: nunca assumir main em silêncio.
[ -n "$DEPLOY_BRANCH" ] || { printf 'ERRO: definir DEPLOY_BRANCH em %s/compose.env.\n' "$SHARED_DIR" >&2; exit 1; }
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }

cd "$APP_DIR"
exec 9>"$BASE_DIR/.deploy.lock"
flock -n 9 || die "outro deploy está a correr."
# O bash já leu este ficheiro inteiro (bloco { ... }): é esta versão que corre até ao fim, mesmo
# que o checkout abaixo traga outra. Guarda-se a impressão para avisar no fim (fase 6, 19/11: a
# CSP do Nginx só ficou certa no deploy seguinte, porque o deploy.sh novo ainda não corria).
RUNNING_DEPLOY_SHA="$(sha256sum "$APP_DIR/deploy/deploy.sh" | cut -c1-12)"

compose() { docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

# Segredos (deploy/setup-secrets.sh): antes de construir, para não parar a meio com a base migrada.
# Só verifica que existem e que este utilizador lê os da app; nunca lê valores.
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$SHARED_DIR/compose.env" | cut -d= -f2- || true)"
[ -n "$SECRETS_DIR" ] || die "falta SECRETS_DIR em $SHARED_DIR/compose.env: correr sudo deploy/setup-secrets.sh install."
for f in pg_owner_password pg_app_password pg_scanner_password database_url_scanner better_auth_secret database_url_app migration_database_url r2_files_secret_access_key resend_api_key turnstile_secret_key appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret r2_scanner_secret_access_key; do
  sudo test -f "$SECRETS_DIR/$f" || die "falta $SECRETS_DIR/$f: correr sudo deploy/setup-secrets.sh install."
done
for f in better_auth_secret database_url_app migration_database_url pg_scanner_password; do
  [ -r "$SECRETS_DIR/$f" ] || die "$SECRETS_DIR/$f sem leitura para o grupo $(id -g) (root:$(id -g) 440)."
done
if grep -qE '^(BETTER_AUTH_SECRET|BETTER_AUTH_SECRETS|AUTH_SECRET|DATABASE_URL|R2_FILES_SECRET_ACCESS_KEY|RESEND_API_KEY|TURNSTILE_SECRET_KEY|APPYPAY_[A-Z_]+)=' "$SHARED_DIR/app.env"; then
  die "app.env ainda tem segredos (em produção a app recusa arrancar): sudo deploy/setup-secrets.sh switch."
fi
# Com armazenamento, o verificador lê o R2 com o token dele, só de leitura (ajuste à fase 8): ID no
# compose.env e chave no segredo. Sem eles o file-scanner não arrancava e os ficheiros ficavam por
# verificar; parar aqui, antes de construir.
if grep -qE '^R2_FILES_BUCKET=.' "$SHARED_DIR/app.env"; then
  grep -qE '^R2_SCANNER_ACCESS_KEY_ID=[0-9a-f]{32}$' "$SHARED_DIR/compose.env" && [ "$(sudo stat -c %s "$SECRETS_DIR/r2_scanner_secret_access_key")" -gt 0 ] \
    || die "falta o token só de leitura do R2 do verificador: deploy/configure-r2-scanner.sh set."
fi

# Escolha dos scripts da base pelas migrações aplicadas (rollback incluído). Lido antes do checkout:
# o código anterior não tem este ficheiro.
# shellcheck source=deploy/lib/db-scripts.sh
. "$APP_DIR/deploy/lib/db-scripts.sh"
# Rollback para antes de uma migração que protege uma regra (ADR-025 §2.4): também antes do checkout.
# shellcheck source=deploy/lib/rollback-guard.sh
. "$APP_DIR/deploy/lib/rollback-guard.sh"
# Configuração do ClamAV em uso (falha de 20/11): também antes do checkout.
# shellcheck source=deploy/lib/clamav-config.sh
. "$APP_DIR/deploy/lib/clamav-config.sh"

PREV_TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null || true)"
PREV_SHA="$(cat "$SHARED_DIR/current_sha" 2>/dev/null || true)"

log "Código"
git fetch --prune --tags origin
REF="${1:-origin/$DEPLOY_BRANCH}"
SHA="$(git rev-parse --verify "$REF^{commit}")" || die "versão desconhecida: $REF"
git checkout --quiet --detach "$SHA"
TAG="$(git rev-parse --short=12 "$SHA")"
echo "A instalar $TAG (anterior: ${PREV_TAG:-nenhuma})"

# Rollback para uma versão anterior a uma migração que protege uma regra de segurança (ADR-025 §2.4):
# avisa e pede confirmação (deploy/lib/rollback-guard.sh). Sem confirmação, o clone volta à versão em
# funcionamento e o deploy pára, antes de tocar na base ou na app. Corre antes de construir quando a
# base já responde, e sempre antes das migrações.
applied_migrations() {
  APP_TAG="$TAG" compose exec -T postgres psql -U versaostudio_owner -d versaostudio -At \
    -c 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL' </dev/null
}
ROLLBACK_RULES_CHECKED=0
check_rollback_rules() {
  local applied lost
  [ "$ROLLBACK_RULES_CHECKED" = 1 ] && return 0
  applied="$(applied_migrations 2>/dev/null)" || return 1
  ROLLBACK_RULES_CHECKED=1
  lost="$(rollback_lost_rules "$APP_DIR" <<< "$applied")"
  [ -n "$lost" ] || return 0
  log "Rollback para antes de regras de segurança"
  rollback_confirm "$lost" && return 0
  [ -z "$PREV_SHA" ] || git checkout --quiet --detach "$PREV_SHA"
  die "rollback não confirmado; o clone voltou a ${PREV_TAG:-a versão anterior} e nada mudou."
}
check_rollback_rules || true

log "Migrações novas"
if [ -n "$PREV_SHA" ]; then
  NEW_MIGRATIONS="$(git diff --name-only --diff-filter=AM "$PREV_SHA" "$SHA" -- prisma/migrations | grep 'migration.sql$' || true)"
else
  NEW_MIGRATIONS="$(git ls-files 'prisma/migrations/*/migration.sql')"
fi
if [ -n "$NEW_MIGRATIONS" ]; then
  echo "$NEW_MIGRATIONS"
  # shellcheck source=deploy/lib/migration-guard.sh
  . "$APP_DIR/deploy/lib/migration-guard.sh"
  # shellcheck disable=SC2086
  if migration_destructive_statements $NEW_MIGRATIONS; then
    [ "${ALLOW_DESTRUCTIVE_MIGRATION:-0}" = "1" ] || die "migração destrutiva acima. Rever e, com autorização, repetir com ALLOW_DESTRUCTIVE_MIGRATION=1."
    echo "AVISO: migração destrutiva autorizada explicitamente."
  fi
else
  echo "Nenhuma."
fi

log "Imagens (inclui os testes obrigatórios: lint, tipos e testes unitários)"
docker build --target runtime --build-arg APP_VERSION="$TAG" -t "versaostudio-app:$TAG" .
docker build --target migrate -t "versaostudio-migrate:$TAG" .

log "Base de dados e Redis"
APP_TAG="$TAG" compose up -d --wait postgres redis
check_rollback_rules || die "não foi possível ler as migrações aplicadas (verificação do rollback); nada mudou."

# O Compose não recria um contentor quando só muda a ORIGEM de um secret (aconteceu na migração
# para /etc/versao-studio/secrets, 18/11): o Postgres continuaria a montar a cópia antiga e, depois
# de ela ser apagada, deixaria de arrancar num reinício. Recriar só quando a origem difere.
stale_secret_mounts() {
  local id
  id="$(APP_TAG="$TAG" compose ps -q "$1")"
  [ -n "$id" ] || { echo 0; return; }
  docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{.Destination}}{{println}}{{end}}{{end}}' "$id" \
    | grep '|/run/secrets/' | grep -vc "^$SECRETS_DIR/" || true
}
if [ "$(stale_secret_mounts postgres)" != 0 ]; then
  log "Postgres recriado: segredos montados de fora de $SECRETS_DIR (o volume de dados mantém-se)"
  APP_TAG="$TAG" compose up -d --force-recreate --wait postgres
fi

if [ -n "$NEW_MIGRATIONS" ]; then
  log "Cópia de segurança antes das migrações"
  "$APP_DIR/deploy/backup.sh" pre-deploy
  log "Migrações"
  APP_TAG="$TAG" compose --profile tools run --rm -T migrate </dev/null
fi

# Scripts da base das migrações aplicadas, não do código instalado (deploy/lib/db-scripts.sh): num
# rollback, o código anterior não conhece a última migração e os privilégios dele já não servem.
log "Scripts da base (privilégios e papel do verificador)"
APPLIED_MIGRATIONS="$(APP_TAG="$TAG" compose exec -T postgres psql -U versaostudio_owner -d versaostudio -At \
  -c 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL' </dev/null)" \
  || die "não foi possível ler as migrações aplicadas."
DB_SCRIPTS="$(db_scripts_dir "$APP_DIR" "$SHARED_DIR/db-scripts" <<< "$APPLIED_MIGRATIONS")" \
  || die "rollback sem os scripts da base certos; a app em funcionamento não foi tocada."
if [ "$DB_SCRIPTS" = "$SHARED_DIR/db-scripts" ]; then
  echo "Rollback: esta versão não conhece a migração $(db_scripts_latest <<< "$APPLIED_MIGRATIONS"); scripts da base de $DB_SCRIPTS."
fi

# Privilégios do papel da aplicação, em todos os deploys (idempotente): repõe-nos se alguma coisa os
# tiver alterado e cobre tabelas novas. Ver deploy/postgres/app-privileges.sql.
log "Privilégios da aplicação"
APP_TAG="$TAG" compose exec -T postgres psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 -q < "$DB_SCRIPTS/app-privileges.sql"

# Papel do verificador de ficheiros (fase 8, ADR-022): nasce sem login na migração; aqui recebe a
# palavra-passe do servidor, em todos os deploys (idempotente; nunca na linha de comandos).
log "Papel do verificador de ficheiros"
APP_TAG="$TAG" SHARED_DIR="$SHARED_DIR" "$DB_SCRIPTS/scanner-login.sh" "$SECRETS_DIR/pg_scanner_password" </dev/null
db_scripts_save "$DB_SCRIPTS" "$SHARED_DIR/db-scripts" "$(db_scripts_latest <<< "$APPLIED_MIGRATIONS")"

log "Aplicação"
APP_TAG="$TAG" compose up -d --no-deps app

healthy() {
  local id status
  id="$(APP_TAG="$TAG" compose ps -q app)"
  for _ in $(seq 1 $((HEALTH_TIMEOUT / 5))); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)"
    [ "$status" = "healthy" ] && return 0
    [ "$status" = "unhealthy" ] && return 1
    sleep 5
  done
  return 1
}

if ! healthy; then
  echo "A nova versão não ficou saudável. Últimos registos:"
  APP_TAG="$TAG" compose logs --tail 80 app || true
  if [ -n "$PREV_TAG" ]; then
    log "Rollback para $PREV_TAG"
    git checkout --quiet --detach "$PREV_SHA"
    # Sem confirmação aqui (a app não pode ficar em baixo à espera), mas com o aviso (ADR-025 §2.4).
    LOST_AUTO="$(rollback_lost_rules "$APP_DIR" <<< "$APPLIED_MIGRATIONS")"
    if [ -n "$LOST_AUTO" ]; then
      printf 'AVISO: a versão reposta (%s) é anterior a regras de segurança; deixa de valer:\n' "$PREV_TAG"
      printf '%s\n' "$LOST_AUTO" | sed 's/^[^|]*|/  - /'
    fi
    APP_TAG="$PREV_TAG" compose up -d --no-deps app
  fi
  if [ -n "$PREV_TAG" ]; then die "deploy de $TAG falhou; a versão $PREV_TAG foi reposta."; fi
  die "deploy de $TAG falhou; não havia versão anterior para repor."
fi

# Antivírus e verificador (fase 8, ADR-022), depois de a app nova estar saudável. Sem --wait no
# ClamAV: o primeiro arranque descarrega as assinaturas (~230 MB) e o verificador espera por ele
# sem gastar tentativas. Um verificador avariado não desfaz o deploy: os ficheiros ficam PENDING,
# ninguém os descarrega (D3) e o monitor.sh avisa.
log "Antivírus e verificador de ficheiros"
if APP_TAG="$TAG" compose config --services | grep -qx file-scanner; then
  APP_TAG="$TAG" compose up -d clamav
  # O compose não recria o contentor quando só muda o clamd.conf ou o freshclam.conf (bind mount de
  # ficheiro: o contentor fica com o antigo, e o clamd só lê a configuração ao arrancar). Aqui, com as
  # assinaturas já no volume, o arranque leva ~1 min; os ficheiros enviados entretanto esperam (PENDING).
  if CLAMAV_STALE="$(clamav_config_stale "$APP_DIR" versaostudio-clamav-1)"; then
    echo "A configuração do ClamAV mudou ($CLAMAV_STALE): a recriar o contentor para o clamd a ler."
    APP_TAG="$TAG" compose up -d --force-recreate --wait --wait-timeout 900 clamav \
      || echo "AVISO: o ClamAV recriado ainda não está saudável; o verificador espera por ele. Correr o verify.sh."
  fi
  APP_TAG="$TAG" compose up -d --no-deps file-scanner
else
  # Rollback para antes da fase 8: esta versão não define os serviços; os que correm ficam como estão.
  echo "Esta versão não define o clamav nem o file-scanner: os contentores em funcionamento mantêm-se."
fi

log "Nginx e certificados"
# Sem certificado o Nginx não arranca e fica em ciclo de reinício; o primeiro é emitido pelo
# deploy/init-ssl.sh, que trata do arranque do Nginx.
APP_DOMAIN="$(grep -E '^APP_DOMAIN=' "$SHARED_DIR/compose.env" | cut -d= -f2-)"
APP_TAG="$TAG" compose up -d certbot
if APP_TAG="$TAG" compose run --rm -T --entrypoint sh certbot -c "test -f /etc/letsencrypt/live/$APP_DOMAIN/fullchain.pem" </dev/null; then
  # Origem do bucket dos ficheiros para a CSP (ADR-019 §3); vazia fora do formato esperado.
  # shellcheck source=deploy/lib/csp.sh
  . "$APP_DIR/deploy/lib/csp.sh"
  R2_FILES_ORIGIN="$(r2_files_origin "$SHARED_DIR/app.env")"
  export R2_FILES_ORIGIN
  # A imagem do Nginx só gera a configuração a partir dos templates ao arrancar: um template novo
  # não chega a um contentor que já corre (os registos sem query string ficaram por aplicar a 18/11).
  # Com templates, snippets ou a origem do R2 alterados: validar num contentor descartável ANTES de
  # tocar no Nginx em funcionamento (um «compose up» com ambiente novo recriava-o logo, sem validar),
  # e só então recriar. A origem entra na impressão: mudar de conta R2 recria o Nginx com a CSP nova.
  NGINX_SHA="$( { cat deploy/nginx/templates/* deploy/nginx/snippets/*; printf '%s' "$R2_FILES_ORIGIN"; } | sha256sum | cut -c1-12)"
  RUNNING_ORIGIN="$(docker exec versaostudio-nginx-1 printenv R2_FILES_ORIGIN 2>/dev/null || true)"
  if [ "$NGINX_SHA" != "$(cat "$SHARED_DIR/nginx_config_sha" 2>/dev/null || true)" ] || [ "$RUNNING_ORIGIN" != "$R2_FILES_ORIGIN" ]; then
    APP_TAG="$TAG" compose run --rm --no-deps -T nginx nginx -t </dev/null \
      || die "a configuração nova do Nginx não passa no nginx -t; o Nginx em funcionamento não foi tocado."
    APP_TAG="$TAG" compose up -d --force-recreate nginx
    echo "$NGINX_SHA" > "$SHARED_DIR/nginx_config_sha"
    echo "Nginx recriado com a configuração $NGINX_SHA."
  else
    APP_TAG="$TAG" compose up -d nginx
  fi
else
  echo "AVISO: ainda não há certificado para $APP_DOMAIN. Correr: deploy/init-ssl.sh $APP_DOMAIN"
fi

echo "$TAG" > "$SHARED_DIR/current_tag"
echo "$SHA" > "$SHARED_DIR/current_sha"
[ -n "$PREV_TAG" ] && [ "$PREV_TAG" != "$TAG" ] && echo "$PREV_TAG" > "$SHARED_DIR/previous_tag"

log "IndexNow (ADR-030): avisar o Bing e o Yandex se o site público mudou"
# Com a app nova já no ar. Envia todas as URLs do sitemap quando algum ficheiro de deploy/lib/indexnow-paths
# mudou desde o último envio aceite (shared/indexnow_sha); sem mudança, nada. Um envio falhado só avisa:
# a app já está no ar e o envio repete-se com deploy/configure-indexnow.sh submit.
INDEXNOW_KEY="$(sed -n 's/^INDEXNOW_KEY=//p' "$SHARED_DIR/app.env" | head -1)"
export INDEXNOW_KEY
if [ -z "$INDEXNOW_KEY" ]; then
  echo "IndexNow desligado (sem INDEXNOW_KEY no app.env; deploy/configure-indexnow.sh set)."
else
  LAST_INDEXNOW="$(cat "$SHARED_DIR/indexnow_sha" 2>/dev/null || true)"
  mapfile -t INDEXNOW_PATHS < <(grep -vE '^[[:space:]]*(#|$)' deploy/lib/indexnow-paths)
  if [ -n "$LAST_INDEXNOW" ] && git cat-file -e "$LAST_INDEXNOW^{commit}" 2>/dev/null \
     && git diff --quiet "$LAST_INDEXNOW" "$SHA" -- "${INDEXNOW_PATHS[@]}"; then
    echo "Site público igual ao do último envio (${LAST_INDEXNOW:0:12}): nada a avisar."
  elif APP_TAG="$TAG" compose run --rm --no-deps -T indexnow-tools </dev/null; then
    echo "$SHA" > "$SHARED_DIR/indexnow_sha"
  else
    echo "AVISO: o envio ao IndexNow falhou; o deploy continua. Repetir: deploy/configure-indexnow.sh submit" >&2
  fi
fi
unset INDEXNOW_KEY

log "Limpeza (mantém as 5 imagens mais recentes e 3 GB de cache de build; volumes nunca são tocados)"
for repo in versaostudio-app versaostudio-migrate; do
  docker image ls "$repo" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' | sort -r | tail -n +6 | cut -f2 \
    | grep -v -e ":$TAG\$" -e ":${PREV_TAG:-none}\$" | xargs -r docker image rm || true
done
# Imagens sem nome (camadas órfãs de builds anteriores) e cache de build acima de 3 GB: a cache
# acelera o próximo build, mas sem tecto cresce a cada deploy (6 GB na auditoria da CPX32).
# O tecto conta só a cache própria: a parte partilhada com as imagens guardadas acima não sai daqui e já está
# limitada pelas 5 imagens. «--max-used-space» diz o tecto; o antigo «--keep-storage» passou a querer dizer o
# mínimo a guardar no buildx recente (P-25, 05/12). Uma falha avisa, mas não pára o deploy: a app já está activa.
docker image prune -f >/dev/null || true
docker builder prune -f --max-used-space 3GB >/dev/null \
  || echo "AVISO: o corte da cache de build falhou; ver docker buildx du. A aplicação nova já está activa." >&2

log "Sistema (logrotate, journald, tarefas agendadas)"
"$APP_DIR/deploy/system/apply.sh" || echo "AVISO: deploy/system/apply.sh falhou; a aplicação nova já está activa. Ver docs/operations/capacity.md." >&2

if [ "$RUNNING_DEPLOY_SHA" != "$(sha256sum "$APP_DIR/deploy/deploy.sh" | cut -c1-12)" ]; then
  printf '\n\033[1;31mAVISO: este deploy trouxe um deploy.sh novo, mas correu o anterior. As mudanças do\n' >&2
  printf 'próprio deploy.sh (Nginx, CSP, passos novos) só valem no próximo: correr outra vez\n' >&2
  printf 'deploy/deploy.sh %s e depois deploy/checks/verify.sh.\033[0m\n' "$TAG" >&2
fi
log "Deploy de $TAG concluído"
APP_TAG="$TAG" compose ps
exit 0
}
