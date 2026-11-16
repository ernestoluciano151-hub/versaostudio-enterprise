#!/usr/bin/env bash
# Primeiro certificado Let's Encrypt. Corre uma vez, como «deploy», depois de o DNS do domínio
# apontar para o IP do servidor (verificar com: dig +short <domínio>).
#
#   deploy/init-ssl.sh <domínio> [email]
#
# O email é opcional: o Let's Encrypt deixou de enviar avisos de expiração em 2025 e a renovação
# é automática (serviço certbot). Se www.<domínio> apontar para o mesmo IP, entra no certificado.
#
# O Nginx não arranca sem certificado e o certbot precisa do Nginx para o desafio HTTP. Por isso:
# certificado provisório auto-assinado → Nginx arranca → certificado real → Nginx recarrega.
set -euo pipefail

DOMAIN="${1:?indicar o domínio}"
EMAIL="${2:-}"
BASE_DIR="/opt/versaostudio"
cd "$BASE_DIR/app"
export APP_TAG="$(cat "$BASE_DIR/shared/current_tag")"
compose() { docker compose --env-file "$BASE_DIR/shared/compose.env" "$@"; }

grep -q "^APP_DOMAIN=$DOMAIN$" "$BASE_DIR/shared/compose.env" \
  || { echo "ERRO: APP_DOMAIN em shared/compose.env não é $DOMAIN." >&2; exit 1; }

LIVE="/etc/letsencrypt/live/$DOMAIN"
# O certificado provisório leva a marca .provisorio. Só esse é apagado: um certificado real nunca é
# tocado, para que correr o script outra vez não deixe a produção sem HTTPS se o pedido falhar.
in_certbot() { compose run --rm --entrypoint sh certbot -c "$1"; }

if in_certbot "test -f $LIVE/fullchain.pem && test ! -f $LIVE/.provisorio"; then
  echo "Já existe um certificado real para $DOMAIN; a renovação é automática (serviço certbot)."
  compose up -d nginx
  exit 0
fi

if ! in_certbot "test -f $LIVE/fullchain.pem"; then
  echo "Certificado provisório..."
  in_certbot "mkdir -p $LIVE && openssl req -x509 -nodes -newkey rsa:2048 -days 1 -keyout $LIVE/privkey.pem -out $LIVE/fullchain.pem -subj /CN=localhost && touch $LIVE/.provisorio"
fi

compose up -d nginx

echo "A pedir o certificado real..."
in_certbot "test -f $LIVE/.provisorio && rm -rf $LIVE /etc/letsencrypt/archive/$DOMAIN /etc/letsencrypt/renewal/$DOMAIN.conf"
# www só entra se resolver para o mesmo IP que o domínio; senão o desafio falharia e nada seria emitido.
NAMES=(-d "$DOMAIN")
APEX_IP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
WWW_IP="$(getent ahostsv4 "www.$DOMAIN" | awk 'NR==1{print $1}' || true)"
if [ -n "$WWW_IP" ] && [ "$WWW_IP" = "$APEX_IP" ]; then NAMES+=(-d "www.$DOMAIN"); fi
if [ -n "$EMAIL" ]; then CONTACT=(--email "$EMAIL" --no-eff-email); else CONTACT=(--register-unsafely-without-email); fi
echo "Nomes no certificado: ${NAMES[*]}"
# --cert-name fixa a pasta live/$DOMAIN, que é o caminho usado pelo Nginx. --entrypoint é obrigatório:
# o serviço certbot tem como entrypoint o ciclo de renovação, que ignoraria estes argumentos.
compose run --rm --entrypoint certbot certbot certonly --webroot -w /var/www/certbot --cert-name "$DOMAIN" \
  "${NAMES[@]}" "${CONTACT[@]}" --agree-tos --non-interactive --key-type ecdsa

compose exec nginx nginx -s reload
echo "HTTPS activo em https://$DOMAIN"
