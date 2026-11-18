#!/usr/bin/env bash
# Rotação do BETTER_AUTH_SECRET (docs/security/secrets-and-owner-bootstrap.md §4.2). Corre como
# «deploy» (usa sudo só para escrever o ficheiro do segredo). Três passos, por esta ordem:
#
#   deploy/rotate-auth-secret.sh add        # versão nova em primeiro lugar; a anterior continua
#                                           # a decifrar. TODAS AS SESSÕES TERMINAM aqui.
#   deploy/rotate-auth-secret.sh reencrypt  # recifra TOTP e códigos de recuperação com a nova
#   deploy/rotate-auth-secret.sh retire     # recifra outra vez (apanha 2FA activados entretanto)
#                                           # e retira as versões anteriores
#
#   deploy/rotate-auth-secret.sh status     # versões no ficheiro (só números) e 2FA por versão
#
# O ficheiro tem uma linha «<versão>:<segredo>» por versão, a actual primeiro. Os valores nunca são
# impressos: só números de versão e contagens. Retirar uma versão sem recifrar parte os 2FA (testado
# em tests/db/auth-secret-rotation.test.ts), por isso o retire recifra sempre antes.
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
  compose logs --tail 40 app || true
  die "a app não ficou saudável. O ficheiro anterior pode ser reposto a partir da cópia indicada acima."
}

reencrypt() {
  log "Recifra dos 2FA com a versão $(current)"
  compose --profile tools run --rm -T auth-tools </dev/null
}

case "${1:-}" in
  status)
    echo "versões no ficheiro (a actual primeiro): $(versions)"
    compose exec -T postgres psql -U versaostudio_owner -d versaostudio -At <<'SQL'
SELECT 'versão ' || CASE WHEN secret LIKE '$ba$%' THEN split_part(secret, '$', 3) ELSE 'sem versão' END
       || ': ' || count(*) || ' 2FA'
FROM "TwoFactor" GROUP BY 1 ORDER BY 1;
SQL
    ;;
  add)
    NEXT=$(( $(versions | tr ' ' '\n' | sort -n | tail -1) + 1 ))
    BACKUP="$SECRETS_DIR/.better_auth_secret.antes-v$NEXT"
    sudo cp -p "$FILE" "$BACKUP"
    { printf '%s:%s\n' "$NEXT" "$(openssl rand -hex 32)"; cat "$FILE"; } | replace_file
    echo "versão $NEXT criada; cópia do ficheiro anterior em $BACKUP (apagada no retire)."
    recreate_app
    echo "Todas as sessões terminaram. Seguinte: deploy/rotate-auth-secret.sh reencrypt"
    ;;
  reencrypt)
    reencrypt
    ;;
  retire)
    [ "$(versions | wc -w)" -gt 1 ] || die "só há uma versão ($(versions)); nada para retirar."
    reencrypt
    head -1 "$FILE" | replace_file
    recreate_app
    sudo find "$SECRETS_DIR" -maxdepth 1 -name '.better_auth_secret.antes-v*' -delete
    echo "Versões anteriores retiradas. Em uso: $(versions)"
    ;;
  *) die "uso: rotate-auth-secret.sh [status | add | reencrypt | retire]" ;;
esac
