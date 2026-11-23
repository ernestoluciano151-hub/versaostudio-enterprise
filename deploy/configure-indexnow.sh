#!/usr/bin/env bash
# IndexNow (ADR-030). Corre como «deploy», no servidor. A chave não é um segredo: o protocolo exige-a
# publicada em https://<domínio>/<chave>.txt, por isso o script mostra-a (para a confirmar no Bing).
#
#   deploy/configure-indexnow.sh set               # gera a chave (openssl rand -hex 16), põe-na no app.env, recria a app
#   deploy/configure-indexnow.sh status            # a chave e o estado do ficheiro da chave no site
#   deploy/configure-indexnow.sh submit [caminhos]  # envia agora: todas as URLs do sitemap, ou só estes caminhos
#
# O «set» recusa substituir uma chave existente: mudar a chave obriga a confirmá-la outra vez no Bing. Se a
# app não ficar saudável, o app.env anterior é reposto.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
APP_ENV="$SHARED_DIR/app.env"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
KEY_RE='^[0-9a-f]{32}$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
TAG="$(cat "$SHARED_DIR/current_tag")"
DOMAIN="$(sed -n 's/^APP_DOMAIN=//p' "$SHARED_DIR/compose.env" | head -1)"
[ -n "$DOMAIN" ] || die "falta APP_DOMAIN em $SHARED_DIR/compose.env."
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

current_key() { sed -n 's/^INDEXNOW_KEY=//p' "$APP_ENV" | head -1; }

# app.env sem INDEXNOW_KEY, mais a linha nova (se houver). Mesmo modo (deploy 600), trocado de uma vez.
write_key() {
  local tmp
  tmp="$(mktemp "$SHARED_DIR/.app.env.XXXXXX")"
  grep -vE '^INDEXNOW_KEY=' "$APP_ENV" > "$tmp" || true
  [ -z "${1:-}" ] || printf 'INDEXNOW_KEY=%s\n' "$1" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$APP_ENV"
}

# O Compose lê o env_file na criação: só um contentor novo vê a chave.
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

# O ficheiro da chave tal como o Bing o lê: «<chave> 200 text/plain; charset=utf-8».
key_file() { curl -s --max-time 10 -w ' %{http_code} %{content_type}' "https://$DOMAIN/$1.txt" || echo " 000"; }

submit() {
  local key
  key="$(current_key)"
  [ -n "$key" ] || die "sem INDEXNOW_KEY: correr primeiro «set»."
  INDEXNOW_KEY="$key" compose run --rm --no-deps -T indexnow-tools node dist/ops/indexnow-submit.mjs "$@" </dev/null
  # Todo o sitemap aceite = a versão em produção está avisada: o próximo deploy só envia se o site mudar.
  [ "$#" -gt 0 ] || cp "$SHARED_DIR/current_sha" "$SHARED_DIR/indexnow_sha"
}

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    KEY="$(current_key)"
    if [ -z "$KEY" ]; then echo "IndexNow: desligado (sem INDEXNOW_KEY)"; exit 0; fi
    echo "IndexNow: chave $KEY"
    echo "ficheiro: https://$DOMAIN/$KEY.txt → $(key_file "$KEY")"
    echo "último envio aceite no deploy: $(cat "$SHARED_DIR/indexnow_sha" 2>/dev/null || echo nenhum)"
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    [ -z "$(current_key)" ] || die "já há uma chave (deploy/configure-indexnow.sh status). Mudá-la obriga a confirmá-la outra vez no Bing; fazer à mão, de propósito."
    KEY="$(openssl rand -hex 16)"
    [[ "$KEY" =~ $KEY_RE ]] || die "a chave gerada não tem o formato esperado."
    cp -p "$APP_ENV" "$APP_ENV.antes-indexnow"
    write_key "$KEY"
    log "Aplicação recriada com a chave IndexNow"
    if ! recreate_app; then
      log "A app não ficou saudável: a repor o app.env anterior"
      mv "$APP_ENV.antes-indexnow" "$APP_ENV"
      recreate_app || die "a app continua sem arrancar: ver «docker compose logs app»."
      die "chave recusada e app.env reposto."
    fi
    rm -f "$APP_ENV.antes-indexnow"
    GOT="$(key_file "$KEY")"
    [ "$GOT" = "$KEY 200 text/plain; charset=utf-8" ] || die "o ficheiro da chave não responde como devia: $GOT"
    echo "IndexNow configurado. Chave: $KEY"
    echo "Ficheiro: https://$DOMAIN/$KEY.txt"
    echo "Envio de teste: deploy/configure-indexnow.sh submit"
    ;;
  submit)
    shift
    submit "$@"
    ;;
  *)
    sed -n '2,10p' "$0"
    exit 2
    ;;
esac
