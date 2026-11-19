#!/usr/bin/env bash
# Rotação do BETTER_AUTH_SECRET (docs/security/secrets-and-owner-bootstrap.md §4.2). Corre como
# «deploy» (usa sudo só para escrever o ficheiro do segredo). Por esta ordem:
#
#   deploy/rotate-auth-secret.sh add        # cópia do ficheiro actual; versão nova (gerada aqui)
#                                           # em primeiro lugar; a anterior continua a decifrar.
#                                           # TODAS AS SESSÕES TERMINAM aqui. Se a app não
#                                           # arrancar, repõe a cópia sozinho.
#   deploy/rotate-auth-secret.sh reencrypt  # recifra TOTP e códigos de recuperação com a nova
#   deploy/rotate-auth-secret.sh check      # cada 2FA decifra só com a versão actual (contagens)
#   deploy/rotate-auth-secret.sh retire     # recifra outra vez (apanha 2FA activados entretanto)
#                                           # e retira as versões anteriores; a cópia fica
#   deploy/rotate-auth-secret.sh forget     # apaga a cópia, depois de confirmadas as entradas
#
#   deploy/rotate-auth-secret.sh status     # versões, impressões digitais e 2FA por versão
#
# O ficheiro tem uma linha «<versão>:<segredo>» por versão, a actual primeiro. Os valores nunca são
# impressos: só versões, impressões digitais (12 primeiros caracteres do SHA-256 do segredo) e
# contagens. Retirar uma versão sem recifrar parte os 2FA (testado em
# tests/db/auth-secret-rotation.test.ts), por isso o retire recifra sempre antes.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$SHARED_DIR/compose.env" | cut -d= -f2- || true)"
FILE="$SECRETS_DIR/better_auth_secret"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ -n "$SECRETS_DIR" ] && [ -f "$FILE" ] || die "falta $FILE (deploy/setup-secrets.sh install)."
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

exec 9>"$BASE_DIR/.deploy.lock"
flock -n 9 || die "um deploy está a correr."

versions() { cut -d: -f1 "$FILE" | grep -E '^[0-9]+$' | tr '\n' ' '; }
current() { head -1 "$FILE" | cut -d: -f1; }
# «v3=abcdef012345 v2=…»: a impressão de cada versão, nunca o valor.
fingerprints() {
  local v secret
  while IFS=: read -r v secret; do
    [ -n "$v" ] && printf 'v%s=%s ' "$v" "$(printf '%s' "$secret" | sha256sum | cut -c1-12)"
  done < "$FILE"
  echo
}

# Escreve o ficheiro novo ao lado e troca-o de uma vez, com o mesmo dono e modo. Lê do stdin.
replace_file() {
  local tmp
  tmp="$(sudo mktemp "$SECRETS_DIR/.novo.XXXXXX")"
  sudo tee "$tmp" >/dev/null
  sudo chown --reference="$FILE" "$tmp"
  sudo chmod --reference="$FILE" "$tmp"
  sudo mv "$tmp" "$FILE"
}

# O Compose monta o ficheiro do anfitrião: só um contentor novo vê o conteúdo novo.
recreate_app() {
  log "Aplicação recriada com as versões: $(versions)"
  compose up -d --no-deps --force-recreate app
  local id status
  id="$(compose ps -q app)"
  for _ in $(seq 1 $((HEALTH_TIMEOUT / 5))); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)"
    [ "$status" = "healthy" ] && { echo "app saudável"; return 0; }
    [ "$status" = "unhealthy" ] && break
    sleep 5
  done
  compose logs --tail 40 app 2>&1 | grep -v -i 'secret' || true
  return 1
}

reencrypt() {
  log "Recifra dos 2FA com a versão $(current)"
  compose --profile tools run --rm -T auth-tools </dev/null
}

check() {
  log "Verificação dos 2FA só com a versão $(current)"
  compose --profile tools run --rm -T auth-tools node dist/ops/check-two-factor.mjs </dev/null
}

case "${1:-}" in
  status)
    echo "versões no ficheiro (a actual primeiro): $(versions)"
    echo "impressões digitais: $(fingerprints)"
    echo "cópias guardadas: $(sudo find "$SECRETS_DIR" -maxdepth 1 -name '.better_auth_secret.antes-v*' -printf '%f (%u:%g %m) ' | sed 's/ $//')"
    compose exec -T postgres psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 -At < deploy/sql/two-factor-versions.sql
    ;;
  add)
    NEXT=$(( $(versions | tr ' ' '\n' | sort -n | tail -1) + 1 ))
    BACKUP="$SECRETS_DIR/.better_auth_secret.antes-v$NEXT"
    [ ! -e "$BACKUP" ] || die "já existe $BACKUP: uma rotação para a versão $NEXT ficou a meio."
    log "Cópia do ficheiro actual (mesmo dono e modo: só root e deploy a lêem)"
    sudo cp -p "$FILE" "$BACKUP"
    echo "cópia: $BACKUP ($(sudo stat -c '%U:%G %a' "$BACKUP")); antes: $(fingerprints)"
    NEW="$(openssl rand -hex 32)"
    [[ "$NEW" =~ ^[0-9a-f]{64}$ ]] || die "o openssl não gerou 64 hex."
    { printf '%s:%s\n' "$NEXT" "$NEW"; cat "$FILE"; } | replace_file
    echo "versão $NEXT criada; impressão digital: $(printf '%s' "$NEW" | sha256sum | cut -c1-12)"
    unset NEW
    if ! recreate_app; then
      log "A app não ficou saudável: a repor a cópia e a recriar a app"
      sudo cp -p "$BACKUP" "$FILE"
      recreate_app || die "a app continua sem arrancar com o ficheiro anterior: ver «docker compose logs app»."
      die "rotação recusada e o ficheiro anterior reposto ($(versions)). A cópia fica em $BACKUP."
    fi
    echo "Todas as sessões terminaram. Seguinte: deploy/rotate-auth-secret.sh reencrypt"
    ;;
  reencrypt)
    reencrypt
    ;;
  check)
    check
    ;;
  retire)
    [ "$(versions | wc -w)" -gt 1 ] || die "só há uma versão ($(versions)); nada para retirar."
    reencrypt
    check
    head -1 "$FILE" | replace_file
    recreate_app || die "a app não ficou saudável sem as versões anteriores: repor com sudo cp -p $SECRETS_DIR/.better_auth_secret.antes-v* (a da versão actual) e recriar."
    echo "Versões anteriores retiradas. Em uso: $(versions). A cópia continua; apagá-la só com «forget»."
    ;;
  forget)
    [ "$(versions | wc -w)" -eq 1 ] || die "ainda há versões anteriores ($(versions)): correr primeiro «retire»."
    log "Cópias apagadas: $(sudo find "$SECRETS_DIR" -maxdepth 1 -name '.better_auth_secret.antes-v*' -printf '%f ')"
    sudo find "$SECRETS_DIR" -maxdepth 1 -name '.better_auth_secret.antes-v*' -delete
    ;;
  *) die "uso: rotate-auth-secret.sh [status | add | reencrypt | check | retire | forget]" ;;
esac
