#!/usr/bin/env bash
# Segredo do Cloudflare Turnstile do formulário de orçamento (SP-3.10, ADR-032 §2.3). Corre como «deploy», no
# servidor; usa sudo só para escrever o ficheiro em /etc/versao-studio/secrets. O segredo é escrito pelo
# responsável e nunca aparece no ecrã, na linha de comando, no ambiente dos contentores nem nos registos.
#
#   deploy/configure-turnstile.sh set      # pede o segredo, confirma-o na Cloudflare e recria a app
#   deploy/configure-turnstile.sh status   # ligado ou desligado (sem valores)
#   deploy/configure-turnstile.sh off      # desliga: esvazia o segredo e recria a app
#
# A chave do site (pública) está no código (src/domain/content/turnstile.ts). Antes de gravar, o «set» manda à
# Cloudflare uma resposta de teste com o segredo: um segredo errado é recusado ali, sem mexer na app. Se a app
# não ficar saudável depois do «set», o script repõe o segredo anterior e recria-a outra vez.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$SHARED_DIR/compose.env" | cut -d= -f2- || true)"
FILE="$SECRETS_DIR/turnstile_secret_key"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
SITEVERIFY=https://challenges.cloudflare.com/turnstile/v0/siteverify
SECRET_RE='^[0-9]x[A-Za-z0-9_-]{16,128}$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
[ -n "$SECRETS_DIR" ] && sudo test -f "$FILE" || die "falta $FILE: correr sudo deploy/setup-secrets.sh install."
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

configured() { [ "$(sudo stat -c %s "$FILE")" -gt 0 ]; }

# Escreve o ficheiro novo ao lado e troca-o de uma vez, com o mesmo dono e modo. Lê do stdin.
replace_secret() {
  local tmp
  tmp="$(sudo mktemp "$SECRETS_DIR/.novo.XXXXXX")"
  sudo tee "$tmp" >/dev/null
  sudo chown --reference="$FILE" "$tmp"
  sudo chmod --reference="$FILE" "$tmp"
  sudo mv "$tmp" "$FILE"
}

# O Compose monta o ficheiro na criação: só um contentor novo vê o valor novo.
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
  compose logs --tail 20 app 2>&1 | grep -v -i 'secret\|key' || true
  return 1
}

# Pergunta à Cloudflare com uma resposta de teste. Um segredo válido dá «invalid-input-response» (a resposta
# é inventada); um segredo errado dá «invalid-input-secret». O segredo vai para o curl num ficheiro de
# configuração temporário (600), nunca na linha de comando. Imprime só os códigos de erro.
check_secret() {
  local cfg out codes
  cfg="$(mktemp)"; out="$(mktemp)"
  trap 'rm -f "$cfg" "$out"' RETURN
  chmod 600 "$cfg"
  printf 'data-urlencode = "secret=%s"\n' "$1" > "$cfg"
  curl -sS --max-time 20 -o "$out" --config "$cfg" --data-urlencode "response=teste-configure-turnstile" "$SITEVERIFY" || die "a Cloudflare não respondeu: tente mais tarde."
  codes="$(python3 -c 'import json,sys
try: print(",".join(json.load(open(sys.argv[1])).get("error-codes", [])))
except Exception: print("resposta-invalida")' "$out")"
  case ",$codes," in
    *,invalid-input-secret,*) die "a Cloudflare recusou o segredo (invalid-input-secret). Copie a «Secret Key» do widget outra vez." ;;
    *,invalid-input-response,*) echo "Cloudflare: segredo aceite." ;;
    *) die "resposta inesperada da Cloudflare ($codes): nada mudou." ;;
  esac
}

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    if configured; then echo "turnstile: ligado"; else echo "turnstile: desligado"; fi
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    read -rsp "Secret Key do Turnstile (começa por 0x; não aparece): " SECRET; echo
    [[ "$SECRET" =~ $SECRET_RE ]] || die "o segredo não tem o formato do Turnstile (0x…)."
    check_secret "$SECRET"

    log "Cópia do estado anterior (para repor se a app não arrancar)"
    OLD_SECRET="$(sudo mktemp "$SECRETS_DIR/.anterior.XXXXXX")"
    sudo cp --preserve=mode,ownership "$FILE" "$OLD_SECRET"

    printf '%s\n' "$SECRET" | replace_secret
    unset SECRET
    log "Aplicação recriada com o Turnstile"
    if recreate_app; then
      sudo rm -f "$OLD_SECRET"
      echo "Turnstile ligado. Teste: envie um pedido em https://versaodigitallda.com/contacto"
    else
      log "A app não ficou saudável: a repor o segredo anterior"
      sudo mv "$OLD_SECRET" "$FILE"
      recreate_app || die "a app continua sem arrancar: ver «docker compose logs app»."
      die "configuração recusada e reposta. Ver docs/operations/environment-variables.md (TURNSTILE_SECRET_KEY)."
    fi
    ;;
  off)
    flock -n 9 || die "um deploy está a correr."
    printf '' | replace_secret
    log "Aplicação recriada sem Turnstile"
    recreate_app || die "a app não ficou saudável: ver «docker compose logs app»."
    ;;
  *)
    sed -n '2,12p' "$0"
    exit 2
    ;;
esac
