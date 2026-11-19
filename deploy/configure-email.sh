#!/usr/bin/env bash
# Envio de e-mail pelo Resend (ADR-020). Corre como «deploy», no servidor; usa sudo só para escrever o
# ficheiro da chave em /etc/versao-studio/secrets. A chave é escrita pelo responsável e nunca aparece
# no ecrã, na linha de comando, no ambiente dos contentores nem nos registos.
#
#   deploy/configure-email.sh set            # pede a chave e o remetente; recria a app
#   deploy/configure-email.sh test <e-mail>  # envia um e-mail de teste pelo Resend (só o estado HTTP)
#   deploy/configure-email.sh status         # configurado ou desligado (sem valores)
#   deploy/configure-email.sh off            # desliga: esvazia a chave e tira o EMAIL_FROM; recria a app
#
# A app só arranca com as duas (chave e remetente) ou com nenhuma. Se a app não ficar saudável depois
# do «set», o script repõe a chave e o app.env anteriores e recria-a outra vez.
set -euo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
APP_ENV="$SHARED_DIR/app.env"
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$SHARED_DIR/compose.env" | cut -d= -f2- || true)"
FILE="$SECRETS_DIR/resend_api_key"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
DEFAULT_FROM="Versão Digital <nao-responder@mail.versaodigitallda.com>"
KEY_RE='^re_[A-Za-z0-9_-]{16,200}$'
FROM_RE='^([^<>"]{1,80} <[^<>[:space:]@]+@[^<>[:space:]@]+\.[A-Za-z]{2,}>|[^<>[:space:]@]+@[^<>[:space:]@]+\.[A-Za-z]{2,})$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
[ -n "$SECRETS_DIR" ] && sudo test -f "$FILE" || die "falta $FILE: correr sudo deploy/setup-secrets.sh install."
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

configured() { [ "$(sudo stat -c %s "$FILE")" -gt 0 ] && grep -qE '^EMAIL_FROM=.' "$APP_ENV"; }

# Escreve o ficheiro novo ao lado e troca-o de uma vez, com o mesmo dono e modo. Lê do stdin.
replace_key() {
  local tmp
  tmp="$(sudo mktemp "$SECRETS_DIR/.novo.XXXXXX")"
  sudo tee "$tmp" >/dev/null
  sudo chown --reference="$FILE" "$tmp"
  sudo chmod --reference="$FILE" "$tmp"
  sudo mv "$tmp" "$FILE"
}

# app.env sem EMAIL_FROM, mais a linha nova (se houver). Mesmo dono e modo (deploy 600).
write_from() {
  local tmp
  tmp="$(mktemp "$SHARED_DIR/.app.env.XXXXXX")"
  grep -vE '^EMAIL_FROM=' "$APP_ENV" > "$tmp" || true
  [ -z "${1:-}" ] || printf 'EMAIL_FROM=%s\n' "$1" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$APP_ENV"
}

# O Compose monta o ficheiro e lê o env_file na criação: só um contentor novo vê os valores novos.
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
  compose logs --tail 20 app 2>&1 | grep -v -i 'key\|bearer' || true
  return 1
}

send_test() {
  local to="$1" cfg out code
  [[ "$to" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[A-Za-z]{2,}$ ]] || die "e-mail de teste inválido."
  configured || die "o envio está desligado: correr primeiro «set»."
  local from
  from="$(sed -n 's/^EMAIL_FROM=//p' "$APP_ENV" | head -1)"
  # A chave vai para o curl num ficheiro de configuração temporário (600), nunca na linha de comando.
  cfg="$(mktemp)"; out="$(mktemp)"
  trap 'rm -f "$cfg" "$out"' RETURN
  chmod 600 "$cfg"
  printf 'header = "Authorization: Bearer %s"\n' "$(sudo cat "$FILE")" > "$cfg"
  code="$(python3 -c 'import json,sys; print(json.dumps({"from":sys.argv[1],"to":[sys.argv[2]],"subject":"Teste de envio — Versão Digital","text":"Teste do envio de e-mails do backoffice da Versão Digital (deploy/configure-email.sh). Pode ignorar."}))' "$from" "$to" \
    | curl -sS --max-time 20 -o "$out" -w '%{http_code}' --config "$cfg" -H 'Content-Type: application/json' --data-binary @- https://api.resend.com/emails || echo 000)"
  if [ "${code:0:1}" = 2 ]; then
    echo "Resend aceitou o e-mail (HTTP $code). Confirme que chegou a $to (veja também o spam)."
  else
    echo "Resend recusou (HTTP $code): $(python3 -c 'import json,sys
try: print(json.load(open(sys.argv[1])).get("message","")[:200])
except Exception: print("")' "$out")"
    exit 1
  fi
}

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    if configured; then echo "e-mail: configurado (remetente: $(sed -n 's/^EMAIL_FROM=//p' "$APP_ENV" | head -1))"; else echo "e-mail: desligado"; fi
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    read -rsp "Chave da API do Resend (começa por re_; não aparece): " KEY; echo
    [[ "$KEY" =~ $KEY_RE ]] || die "a chave não tem o formato do Resend (re_…)."
    read -rp "Remetente [$DEFAULT_FROM]: " FROM
    FROM="${FROM:-$DEFAULT_FROM}"
    [[ "$FROM" =~ $FROM_RE ]] || die "remetente inválido: «Nome <endereço>» ou só o endereço."

    log "Cópia do estado anterior (para repor se a app não arrancar)"
    OLD_KEY="$(sudo mktemp "$SECRETS_DIR/.anterior.XXXXXX")"
    sudo cp --preserve=mode,ownership "$FILE" "$OLD_KEY"
    OLD_FROM="$(sed -n 's/^EMAIL_FROM=//p' "$APP_ENV" | head -1)"

    printf '%s\n' "$KEY" | replace_key
    unset KEY
    write_from "$FROM"
    log "Aplicação recriada com o envio de e-mail"
    if recreate_app; then
      sudo rm -f "$OLD_KEY"
      echo "Envio configurado. Teste: deploy/configure-email.sh test <o-seu-e-mail>"
    else
      log "A app não ficou saudável: a repor a chave e o remetente anteriores"
      sudo mv "$OLD_KEY" "$FILE"
      write_from "$OLD_FROM"
      recreate_app || die "a app continua sem arrancar: ver «docker compose logs app»."
      die "configuração recusada e reposta. Ver docs/operations/environment-variables.md (RESEND_API_KEY, EMAIL_FROM)."
    fi
    ;;
  test)
    send_test "${2:-}"
    ;;
  off)
    flock -n 9 || die "um deploy está a correr."
    printf '' | replace_key
    write_from ""
    log "Aplicação recriada sem envio de e-mail"
    recreate_app || die "a app não ficou saudável: ver «docker compose logs app»."
    ;;
  *)
    sed -n '2,12p' "$0"
    exit 2
    ;;
esac
