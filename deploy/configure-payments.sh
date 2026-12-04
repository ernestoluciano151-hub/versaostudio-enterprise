#!/usr/bin/env bash
# Pagamentos por referência pelo EasyPay / AppyPay (ADR-046 §3). Corre como «deploy», no servidor; usa sudo só
# para escrever os ficheiros em /etc/versao-studio/secrets. Os quatro valores são escritos pelo responsável e
# nunca aparecem no ecrã, na linha de comando, no ambiente dos contentores nem nos registos.
#
#   deploy/configure-payments.sh set      # pede os quatro valores, confirma-os na AppyPay e recria a app
#   deploy/configure-payments.sh check    # pede um token com os valores guardados (só o resultado)
#   deploy/configure-payments.sh status   # ligados ou desligados (sem valores)
#   deploy/configure-payments.sh off      # desliga: esvazia os quatro valores e recria a app
#
# Os quatro valores, do portal do EasyPay: o identificador de cliente e o segredo da API do site, a chave da
# aplicação de referências e o valor do cabeçalho do aviso (webhook). Antes de gravar, o «set» pede um token à
# AppyPay com o identificador e o segredo: se forem recusados, nada muda. Pedir um token não cria cobranças.
# Liga sempre a AppyPay verdadeira (PAYMENTS_GATEWAY=appypay): o ambiente de testes não corre neste servidor.
# Se a app não ficar saudável depois do «set», o script repõe os valores anteriores e recria-a outra vez.
set -euo pipefail
umask 077

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
APP_ENV="$SHARED_DIR/app.env"
SECRETS_DIR="$(grep -E '^SECRETS_DIR=' "$SHARED_DIR/compose.env" | cut -d= -f2- || true)"
FILES=(appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret)
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
# Produção da AppyPay (src/infra/payments/appypay.ts, APPYPAY_ENVIRONMENTS.production). O resource é público.
TOKEN_URL=https://login.microsoftonline.com/auth.appypay.co.ao/oauth2/token
RESOURCE=bee57785-7a19-4f1c-9c8d-aa03f2f0e333
# As mesmas regras de src/infra/config/env.ts.
ID_RE='^[A-Za-z0-9-]{8,64}$'
SECRET_RE='^[!-~]{16,256}$'
KEY_RE='^[A-Za-z0-9-]{8,64}$'
WEBHOOK_RE='^[A-Za-z0-9_-]{32,128}$'

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
# Compara com a regra em bytes: o intervalo «!-~» (ASCII visível) não depende do idioma do servidor.
matches() { local LC_ALL=C; [[ "$1" =~ $2 ]]; }
# Pasta temporária dos dois valores usados para pedir o token. Apagada ao sair, corra como correr.
TMP_DIR=""
trap '[ -z "$TMP_DIR" ] || rm -rf "$TMP_DIR"' EXIT
[ "$(id -un)" = deploy ] || die "corre como deploy (não como root)."
[ -n "$SECRETS_DIR" ] || die "falta SECRETS_DIR em $SHARED_DIR/compose.env: correr sudo deploy/setup-secrets.sh install."
for f in "${FILES[@]}"; do
  sudo test -f "$SECRETS_DIR/$f" || die "falta $SECRETS_DIR/$f: correr sudo deploy/setup-secrets.sh install."
done
TAG="$(cat "$SHARED_DIR/current_tag")"
cd "$BASE_DIR/app"
# shellcheck source=deploy/lib/appypay-token.sh
. "$BASE_DIR/app/deploy/lib/appypay-token.sh"
compose() { APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

# Quantos dos quatro ficheiros têm valor.
filled() {
  local n=0 f
  for f in "${FILES[@]}"; do
    [ "$(sudo stat -c %s "$SECRETS_DIR/$f")" -gt 0 ] && n=$((n+1))
  done
  echo "$n"
}
gateway_line() { sed -n 's/^PAYMENTS_GATEWAY=//p' "$APP_ENV" | head -1; }

# Escreve o ficheiro novo ao lado e troca-o de uma vez, com o mesmo dono e modo. Lê do stdin.
replace_secret() {
  local file="$SECRETS_DIR/$1" tmp
  tmp="$(sudo mktemp "$SECRETS_DIR/.novo.XXXXXX")"
  sudo tee "$tmp" >/dev/null
  sudo chown --reference="$file" "$tmp"
  sudo chmod --reference="$file" "$tmp"
  sudo mv "$tmp" "$file"
}

# app.env sem PAYMENTS_GATEWAY, mais a linha nova (se houver). Mesmo dono e modo (deploy 600).
write_gateway() {
  local tmp
  tmp="$(mktemp "$SHARED_DIR/.app.env.XXXXXX")"
  grep -vE '^PAYMENTS_GATEWAY=' "$APP_ENV" > "$tmp" || true
  [ -z "${1:-}" ] || printf 'PAYMENTS_GATEWAY=%s\n' "$1" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$APP_ENV"
}

# O Compose monta os ficheiros e lê o env_file na criação: só um contentor novo vê os valores novos.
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
  compose logs --tail 20 app 2>&1 | grep -v -i 'secret\|key\|bearer\|token' || true
  return 1
}

# Confirma o identificador e o segredo pedindo um token. Os dois valores estão em "$TMP_DIR/id" e
# "$TMP_DIR/secret" (600, sem quebra de linha), e a pasta é apagada logo a seguir.
check_credentials() {
  local verdict status=0
  verdict="$(appypay_token_check "$TOKEN_URL" "$RESOURCE" "$TMP_DIR/id" "$TMP_DIR/secret")" || status=$?
  rm -rf "$TMP_DIR"
  TMP_DIR=""
  case "$status" in
    0) echo "AppyPay: identificador e segredo aceites." ;;
    1) die "a AppyPay recusou as credenciais (${verdict#recusado:}). Nada mudou. AADSTS7000215 é o segredo errado; AADSTS700016 é o identificador errado." ;;
    *) die "a AppyPay não respondeu: nada mudou. Tente mais tarde." ;;
  esac
}

exec 9>"$BASE_DIR/.deploy.lock"

case "${1:-}" in
  status)
    case "$(filled):$(gateway_line)" in
      4:appypay) echo "pagamentos: ligados (AppyPay, produção)" ;;
      0:) echo "pagamentos: desligados" ;;
      *) echo "pagamentos: configuração incompleta (correr «set» ou «off»)"; exit 1 ;;
    esac
    ;;
  check)
    [ "$(filled):$(gateway_line)" = "4:appypay" ] || die "os pagamentos estão desligados: correr primeiro «set»."
    TMP_DIR="$(mktemp -d)"
    sudo cat "$SECRETS_DIR/appypay_client_id" | tr -d '\n' > "$TMP_DIR/id"
    sudo cat "$SECRETS_DIR/appypay_client_secret" | tr -d '\n' > "$TMP_DIR/secret"
    check_credentials
    ;;
  set)
    flock -n 9 || die "um deploy está a correr."
    read -rsp "Identificador de cliente (client id; não aparece): " CLIENT_ID; echo
    matches "$CLIENT_ID" "$ID_RE" || die "o identificador de cliente não tem o formato esperado."
    read -rsp "Segredo da API do site (não aparece): " CLIENT_SECRET; echo
    matches "$CLIENT_SECRET" "$SECRET_RE" || die "o segredo da API não tem o formato esperado (16 a 256 caracteres, sem espaços)."
    read -rsp "Chave da aplicação de referências (não aparece): " REFERENCE_KEY; echo
    matches "$REFERENCE_KEY" "$KEY_RE" || die "a chave da aplicação não tem o formato esperado."
    read -rsp "Valor do cabeçalho do aviso, o mesmo que está no portal (não aparece): " WEBHOOK_SECRET; echo
    matches "$WEBHOOK_SECRET" "$WEBHOOK_RE" || die "o valor do cabeçalho do aviso tem de ter 32 a 128 letras, algarismos, «_» ou «-»."
    TMP_DIR="$(mktemp -d)"
    printf '%s' "$CLIENT_ID" > "$TMP_DIR/id"
    printf '%s' "$CLIENT_SECRET" > "$TMP_DIR/secret"
    check_credentials

    log "Cópia do estado anterior (para repor se a app não arrancar)"
    OLD_DIR="$(sudo mktemp -d "$SECRETS_DIR/.anterior.XXXXXX")"
    for f in "${FILES[@]}"; do sudo cp --preserve=mode,ownership "$SECRETS_DIR/$f" "$OLD_DIR/$f"; done
    OLD_GATEWAY="$(gateway_line)"

    printf '%s\n' "$CLIENT_ID" | replace_secret appypay_client_id
    printf '%s\n' "$CLIENT_SECRET" | replace_secret appypay_client_secret
    printf '%s\n' "$REFERENCE_KEY" | replace_secret appypay_reference_key
    printf '%s\n' "$WEBHOOK_SECRET" | replace_secret appypay_webhook_secret
    unset CLIENT_ID CLIENT_SECRET REFERENCE_KEY WEBHOOK_SECRET
    write_gateway appypay
    log "Aplicação recriada com os pagamentos ligados"
    if recreate_app; then
      sudo rm -rf "$OLD_DIR"
      echo "Pagamentos ligados. Confirmar: deploy/configure-payments.sh check"
    else
      log "A app não ficou saudável: a repor os valores anteriores"
      for f in "${FILES[@]}"; do sudo mv "$OLD_DIR/$f" "$SECRETS_DIR/$f"; done
      sudo rm -rf "$OLD_DIR"
      write_gateway "$OLD_GATEWAY"
      recreate_app || die "a app continua sem arrancar: ver «docker compose logs app»."
      die "configuração recusada e reposta. Ver docs/operations/environment-variables.md (PAYMENTS_GATEWAY, APPYPAY_*)."
    fi
    ;;
  off)
    flock -n 9 || die "um deploy está a correr."
    for f in "${FILES[@]}"; do printf '' | replace_secret "$f"; done
    write_gateway ""
    log "Aplicação recriada sem pagamentos"
    recreate_app || die "a app não ficou saudável: ver «docker compose logs app»."
    ;;
  *)
    sed -n '2,15p' "$0"
    exit 2
    ;;
esac
