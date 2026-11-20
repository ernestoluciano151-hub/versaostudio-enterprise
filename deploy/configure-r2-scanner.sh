#!/usr/bin/env bash
# Token do R2 do verificador de ficheiros, só de leitura (ajuste à fase 8, ADR-023 §2.2). Corre como
# «deploy», no servidor; usa sudo só para o ficheiro da chave em /etc/versao-studio/secrets. O ID e a
# chave são escritos pelo responsável e nunca aparecem no ecrã, na linha de comando, no ambiente dos
# contentores (a chave vai por ficheiro) nem nos registos.
#
#   deploy/configure-r2-scanner.sh set      # pede o Access Key ID e a Secret Access Key do token
#   deploy/configure-r2-scanner.sh check    # prova, no contentor file-scanner: lê, não escreve nem apaga
#   deploy/configure-r2-scanner.sh status   # configurado ou não (sem valores)
#
# O token cria-se na Cloudflare (R2 → Manage R2 API Tokens → Create API token): permissão «Object Read
# only», só no bucket dos ficheiros (R2_FILES_BUCKET no app.env). Tem de ser outro, não o da aplicação.
# Se o file-scanner em funcionamento já usar este token (versão com o ajuste instalada), o «set»
# recria-o e prova o token; se a prova falhar, repõe o anterior. Antes disso, só guarda: o deploy
# seguinte usa-o.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
APP_ENV="$SHARED_DIR/app.env"
COMPOSE_ENV="$SHARED_DIR/compose.env"
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$COMPOSE_ENV" | cut -d= -f2- || true)"
FILE="$SECRETS_DIR/r2_scanner_secret_access_key"
APP_FILE="$SECRETS_DIR/r2_files_secret_access_key"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
# Credenciais S3 do R2: Access Key ID com 32 e Secret Access Key com 64 caracteres hexadecimais.
ID_RE='^[0-9a-f]{32}$'
SECRET_RE='^[0-9a-f]{64}$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
[ -n "$SECRETS_DIR" ] || die "falta SECRETS_DIR em $COMPOSE_ENV: correr sudo deploy/setup-secrets.sh install."
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$COMPOSE_ENV" "$@"; }

configured() { grep -qE '^R2_SCANNER_ACCESS_KEY_ID=[0-9a-f]{32}$' "$COMPOSE_ENV" && [ "$(sudo stat -c %s "$FILE" 2>/dev/null || echo 0)" -gt 0 ]; }

# O file-scanner em funcionamento já lê o token dele (e a imagem tem a prova)?
scanner_uses_own_token() {
  grep -q 'R2_FILES_SECRET_ACCESS_KEY_FILE: /run/secrets/r2_scanner_secret_access_key' docker-compose.yml \
    && compose exec -T file-scanner test -f dist/ops/r2-token-check.mjs </dev/null 2>/dev/null
}

# Escreve a chave nova ao lado e troca-a de uma vez: root, grupo deploy (o «node» do contentor), 440.
# Lê do stdin.
replace_key() {
  local tmp
  tmp="$(sudo mktemp "$SECRETS_DIR/.novo.XXXXXX")"
  sudo tee "$tmp" >/dev/null
  sudo chown root:deploy "$tmp"
  sudo chmod 440 "$tmp"
  sudo mv "$tmp" "$FILE"
}

# compose.env sem R2_SCANNER_ACCESS_KEY_ID, mais a linha nova (se houver). Mesmo dono e modo.
write_id() {
  local tmp
  tmp="$(mktemp "$SHARED_DIR/.compose.env.XXXXXX")"
  grep -vE '^R2_SCANNER_ACCESS_KEY_ID=' "$COMPOSE_ENV" > "$tmp" || true
  [ -z "${1:-}" ] || printf 'R2_SCANNER_ACCESS_KEY_ID=%s\n' "$1" >> "$tmp"
  chmod --reference="$COMPOSE_ENV" "$tmp"
  mv "$tmp" "$COMPOSE_ENV"
}

# O Compose lê o segredo e o ambiente na criação: só um contentor novo vê o token novo.
recreate_scanner() {
  compose up -d --no-deps --force-recreate file-scanner
  local id status
  id="$(compose ps -q file-scanner)"
  for _ in $(seq 1 $((HEALTH_TIMEOUT / 5))); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)"
    [ "$status" = "healthy" ] && return 0
    [ "$status" = "unhealthy" ] && break
    sleep 5
  done
  compose logs --tail 20 file-scanner 2>&1 | grep -v -i 'secret\|key\|signature' || true
  return 1
}

prove() { compose exec -T file-scanner node dist/ops/r2-token-check.mjs </dev/null; }

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    if configured; then echo "token do verificador: configurado"; else echo "token do verificador: por configurar"; fi
    ;;
  check)
    configured || die "o token do verificador não está configurado: correr «set»."
    scanner_uses_own_token || die "o file-scanner em funcionamento ainda não usa o token dele: fazer o deploy desta versão."
    prove
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    read -rsp "Access Key ID do token só de leitura (não aparece): " KEY_ID; echo
    read -rsp "Secret Access Key do mesmo token (não aparece): " SECRET; echo
    [[ "$KEY_ID" =~ $ID_RE ]] || die "o Access Key ID não tem o formato do R2 (32 caracteres hexadecimais)."
    [[ "$SECRET" =~ $SECRET_RE ]] || die "a Secret Access Key não tem o formato do R2 (64 caracteres hexadecimais)."
    # Nunca o token da aplicação (escreve): comparado em memória, nada é impresso.
    [ "$KEY_ID" != "$(sed -n 's/^R2_FILES_ACCESS_KEY_ID=//p' "$APP_ENV" | head -1)" ] || die "esse é o token da aplicação: criar outro, só de leitura."
    [ "$SECRET" != "$(sudo cat "$APP_FILE" 2>/dev/null | tr -d '\n')" ] || die "essa é a chave da aplicação: criar outro token, só de leitura."

    log "Cópia do estado anterior (para repor se a prova falhar)"
    sudo test -f "$FILE" || { printf '' | replace_key; }
    OLD_KEY="$(sudo mktemp "$SECRETS_DIR/.anterior.XXXXXX")"
    sudo cp --preserve=mode,ownership "$FILE" "$OLD_KEY"
    OLD_ID="$(sed -n 's/^R2_SCANNER_ACCESS_KEY_ID=//p' "$COMPOSE_ENV" | head -1)"

    printf '%s\n' "$SECRET" | replace_key
    unset SECRET
    write_id "$KEY_ID"
    unset KEY_ID

    if ! scanner_uses_own_token; then
      sudo rm -f "$OLD_KEY"
      echo "Token guardado. A versão em funcionamento ainda não o usa: o próximo deploy usa-o; depois, «deploy/configure-r2-scanner.sh check»."
      exit 0
    fi
    log "Verificador recriado com o token novo; prova de só leitura"
    if recreate_scanner && prove; then
      sudo rm -f "$OLD_KEY"
      echo "Token do verificador configurado e provado."
    else
      log "Prova falhada: a repor o token anterior"
      sudo mv "$OLD_KEY" "$FILE"
      write_id "$OLD_ID"
      recreate_scanner || true
      die "token recusado e reposto o anterior. Confirmar na Cloudflare: «Object Read only», só no bucket dos ficheiros."
    fi
    ;;
  *)
    sed -n '2,15p' "$0"
    exit 2
    ;;
esac
