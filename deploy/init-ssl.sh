#!/usr/bin/env bash
# Primeiro certificado Let's Encrypt. Corre uma vez, como «deploy», depois do primeiro deploy e de o
# DNS do domínio apontar para o IP do servidor (verificar com: dig +short <domínio>).
#
#   deploy/init-ssl.sh <domínio> [email]
#
# O email é opcional: o Let's Encrypt deixou de enviar avisos de expiração em 2025 e a renovação
# é automática (serviço certbot). Se www.<domínio> apontar para o mesmo IP, entra no certificado.
#
# O Nginx não arranca sem certificado e o certbot precisa do Nginx para o desafio HTTP. Por isso:
#   1. certificado provisório auto-assinado (marcado com .provisorio) → Nginx arranca
#   2. esperar até o Nginx responder no caminho do desafio
#   3. ensaio contra o servidor de testes do Let's Encrypt (não gasta os limites de produção)
#   4. retirar o provisório e pedir o certificado real → recarregar o Nginx
# Se o pedido real falhar, o provisório é reposto: o Nginx continua a poder reiniciar.
# Um certificado real nunca é apagado; correr o script outra vez é seguro.
set -euo pipefail

DOMAIN="${1:?indicar o domínio}"
EMAIL="${2:-}"
BASE_DIR="/opt/versaostudio"
cd "$BASE_DIR/app"
APP_TAG="$(cat "$BASE_DIR/shared/current_tag")"
export APP_TAG
compose() { docker compose --env-file "$BASE_DIR/shared/compose.env" "$@"; }
# A mesma origem do R2 que o deploy.sh dá ao Nginx: sem ela, o «compose up» recriava-o com a CSP
# sem o R2 e os envios paravam (ADR-019 §3).
# shellcheck source=deploy/lib/csp.sh
. "$BASE_DIR/app/deploy/lib/csp.sh"
R2_FILES_ORIGIN="$(r2_files_origin "$BASE_DIR/shared/app.env")"
export R2_FILES_ORIGIN
in_certbot() { compose run --rm -T --entrypoint sh certbot -c "$1" </dev/null; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }

grep -q "^APP_DOMAIN=$DOMAIN$" "$BASE_DIR/shared/compose.env" \
  || die "APP_DOMAIN em shared/compose.env não é $DOMAIN."

LIVE="/etc/letsencrypt/live/$DOMAIN"
make_dummy() {
  in_certbot "mkdir -p $LIVE && openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
    -keyout $LIVE/privkey.pem -out $LIVE/fullchain.pem -subj /CN=localhost 2>/dev/null && touch $LIVE/.provisorio"
}

if in_certbot "test -f $LIVE/fullchain.pem && test ! -f $LIVE/.provisorio"; then
  echo "Já existe um certificado real para $DOMAIN; a renovação é automática (serviço certbot)."
  compose up -d nginx
  exit 0
fi

if ! in_certbot "test -f $LIVE/fullchain.pem"; then
  echo "Certificado provisório..."
  make_dummy
fi

compose up -d nginx
# Esperar pelo Nginx a servir o caminho do desafio (404 = Nginx de pé e ficheiro inexistente).
echo "A esperar pelo Nginx..."
code=000
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" \
    "http://127.0.0.1/.well-known/acme-challenge/sonda" || true)"
  [ "$code" = "404" ] && break
  sleep 2
done
[ "$code" = "404" ] || die "o Nginx não respondeu no porto 80 (último código: $code). Ver: docker compose logs nginx"

# www só entra se resolver para o mesmo IP que o domínio; senão o desafio falharia e nada seria emitido.
NAMES=(-d "$DOMAIN")
APEX_IP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
WWW_IP="$(getent ahostsv4 "www.$DOMAIN" | awk 'NR==1{print $1}' || true)"
if [ -n "$WWW_IP" ] && [ "$WWW_IP" = "$APEX_IP" ]; then NAMES+=(-d "www.$DOMAIN"); fi
if [ -n "$EMAIL" ]; then CONTACT=(--email "$EMAIL" --no-eff-email); else CONTACT=(--register-unsafely-without-email); fi
echo "Nomes no certificado: ${NAMES[*]}"

# --entrypoint é obrigatório: o serviço certbot tem como entrypoint o ciclo de renovação, que
# ignoraria estes argumentos. --cert-name fixa a pasta live/$DOMAIN, que é a usada pelo Nginx.
certonly() {
  compose run --rm -T --entrypoint certbot certbot certonly --webroot -w /var/www/certbot \
    --cert-name "$DOMAIN" "${NAMES[@]}" "${CONTACT[@]}" --agree-tos --non-interactive --key-type ecdsa "$@" </dev/null
}

echo "Ensaio no servidor de testes do Let's Encrypt..."
certonly --dry-run || die "o ensaio falhou; nada foi alterado (o provisório continua activo)."

echo "A pedir o certificado real..."
in_certbot "test -f $LIVE/.provisorio && rm -rf $LIVE /etc/letsencrypt/archive/$DOMAIN /etc/letsencrypt/renewal/$DOMAIN.conf"
if ! certonly; then
  echo "O pedido real falhou; a repor o certificado provisório para o Nginx poder reiniciar." >&2
  make_dummy
  exit 1
fi

compose exec nginx nginx -s reload
echo "HTTPS activo em https://$DOMAIN"
