#!/usr/bin/env bash
# Pedidos de orçamento do site (SP-3, ADR-032). Corre como «deploy», no servidor. Sem segredos: a organização que
# recebe os pedidos (o id, lido da base) e o endereço que recebe o aviso de cada pedido, no app.env.
#
#   deploy/configure-leads.sh set [<e-mail do aviso>]   # liga o formulário; com e-mail, liga também o aviso
#   deploy/configure-leads.sh status                      # organização e aviso (sem dados de pedidos)
#   deploy/configure-leads.sh off                         # desliga: o formulário passa a mandar para o WhatsApp
#
# Com mais de uma organização na base, escolhe-se pelo slug: SLUG=<slug> deploy/configure-leads.sh set …
# O aviso por e-mail precisa do Resend ligado (deploy/configure-email.sh). Se a app não ficar saudável, o
# app.env anterior é reposto.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
APP_ENV="$SHARED_DIR/app.env"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
EMAIL_RE='^[^<>[:space:]@]+@[^<>[:space:]@]+\.[A-Za-z]{2,}$'
ID_RE='^[a-z0-9-]{20,64}$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }
psql_owner() { compose exec -T postgres psql -U versaostudio_owner -d versaostudio -At "$@" </dev/null; }

value() { sed -n "s/^$1=//p" "$APP_ENV" | head -1; }

# app.env sem as duas variáveis, mais as linhas novas. Mesmo modo (deploy 600), trocado de uma vez.
write_env() {
  local tmp
  tmp="$(mktemp "$SHARED_DIR/.app.env.XXXXXX")"
  grep -vE '^(SITE_ORGANIZATION_ID|LEADS_NOTIFY_TO)=' "$APP_ENV" > "$tmp" || true
  [ -z "${1:-}" ] || printf 'SITE_ORGANIZATION_ID=%s\n' "$1" >> "$tmp"
  [ -z "${2:-}" ] || printf 'LEADS_NOTIFY_TO=%s\n' "$2" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$APP_ENV"
}

recreate_app() {
  compose up -d --no-deps --force-recreate app
  local id status
  id="$(compose ps -q app)"
  for _ in $(seq 1 $((HEALTH_TIMEOUT / 5))); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)"
    [ "$status" = "healthy" ] && { echo "app saudável"; return 0; }
    [ "$status" = "unhealthy" ] && break
    sleep 5
  done
  compose logs --tail 20 app 2>&1 || true
  return 1
}

apply() {
  cp -p "$APP_ENV" "$APP_ENV.antes-leads"
  write_env "$@"
  log "Aplicação recriada"
  if ! recreate_app; then
    log "A app não ficou saudável: a repor o app.env anterior"
    mv "$APP_ENV.antes-leads" "$APP_ENV"
    recreate_app || die "a app continua sem arrancar: ver «docker compose logs app»."
    die "configuração recusada e app.env reposto."
  fi
  rm -f "$APP_ENV.antes-leads"
}

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    ORG="$(value SITE_ORGANIZATION_ID)"
    if [ -z "$ORG" ]; then echo "Pedidos: desligados (sem SITE_ORGANIZATION_ID); o formulário manda para o WhatsApp"; exit 0; fi
    [[ "$ORG" =~ $ID_RE ]] || die "SITE_ORGANIZATION_ID fora do formato."
    echo "Pedidos: organização $(psql_owner -c "select name || ' (' || slug || ')' from \"Organization\" where id = '$ORG'")"
    TO="$(value LEADS_NOTIFY_TO)"
    echo "Aviso por e-mail: ${TO:-desligado}"
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    TO="${2:-}"
    [ -z "$TO" ] || [[ "$TO" =~ $EMAIL_RE ]] || die "e-mail do aviso inválido."
    if [ -n "$TO" ] && ! grep -qE '^EMAIL_FROM=.' "$APP_ENV"; then die "o envio de e-mail está desligado: correr primeiro deploy/configure-email.sh set."; fi
    if [ -n "${SLUG:-}" ]; then
      [[ "$SLUG" =~ ^[a-z0-9-]{2,64}$ ]] || die "slug inválido."
      ORG="$(psql_owner -c "select id from \"Organization\" where slug = '$SLUG'")"
    else
      [ "$(psql_owner -c 'select count(*) from "Organization"')" = 1 ] || die "há mais de uma organização: indicar SLUG=<slug>."
      ORG="$(psql_owner -c 'select id from "Organization"')"
    fi
    [[ "$ORG" =~ $ID_RE ]] || die "organização não encontrada."
    apply "$ORG" "$TO"
    echo "Pedidos ligados: organização $(psql_owner -c "select name from \"Organization\" where id = '$ORG'")."
    [ -n "$TO" ] && echo "Aviso de cada pedido para: $TO" || echo "Sem aviso por e-mail: os pedidos ficam em /admin/leads."
    ;;
  off)
    flock -n 9 || die "um deploy está a correr."
    apply "" ""
    echo "Pedidos desligados: o formulário manda para o WhatsApp. Os pedidos já recebidos ficam na base."
    ;;
  *)
    sed -n '2,11p' "$0"
    exit 2
    ;;
esac
