#!/usr/bin/env bash
# Configura a cópia de segurança fora do servidor (Cloudflare R2). Corre uma vez, como «deploy»,
# numa sessão interactiva:
#
#   ssh -t deploy@<ip> /opt/versaostudio/app/deploy/configure-offsite-backup.sh
#
# Antes, no painel da Cloudflare (R2):
#   1. criar um bucket SÓ para cópias de segurança (ex.: versaostudio-backups), sem acesso público;
#   2. criar um token de API do R2 com «Object Read & Write» limitado a esse bucket.
# As credenciais são escritas à mão, aqui, e ficam só em shared/secrets/r2_backup.env (600).
# Nada é mostrado no ecrã. No fim, testa escrita, leitura e apagamento no bucket.
set -euo pipefail

SECRETS="/opt/versaostudio/shared/secrets/r2_backup.env"
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ -t 0 ] || die "correr numa sessão interactiva (ssh -t)."
command -v docker >/dev/null || die "docker não encontrado."
# shellcheck source=deploy/lib/r2.sh
. "$(dirname "$(readlink -f "$0")")/lib/r2.sh"

if [ -s "$SECRETS" ]; then
  read -rp "Já existe configuração. Substituir? [s/N] " ans
  [ "$ans" = "s" ] || { echo "Nada alterado."; exit 0; }
fi

read -rp  "Account ID da Cloudflare (32 caracteres hex): " ACCOUNT
read -rp  "Nome do bucket das cópias: " BUCKET
read -rp  "O bucket foi criado na jurisdição UE (EU)? [s/N] " EU
read -rsp "Access Key ID do token R2 (não aparece): " KEY_ID; echo
read -rsp "Secret Access Key do token R2 (não aparece): " SECRET; echo

[[ "$ACCOUNT" =~ ^[0-9a-f]{32}$ ]] || die "Account ID com formato inesperado."
[[ "$BUCKET" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "nome de bucket inválido."
[[ "$KEY_ID" =~ ^[0-9a-f]{32}$ ]] || die "Access Key ID com formato inesperado (32 hex)."
[[ "$SECRET" =~ ^[0-9a-f]{64}$ ]] || die "Secret Access Key com formato inesperado (64 hex)."

if [ "$EU" = "s" ]; then ENDPOINT="https://$ACCOUNT.eu.r2.cloudflarestorage.com"; else ENDPOINT="https://$ACCOUNT.r2.cloudflarestorage.com"; fi

TMP="$(mktemp "$SECRETS.XXXX")"
chmod 600 "$TMP"
printf 'R2_ACCOUNT_ID=%q\nR2_BUCKET=%q\nR2_ENDPOINT=%q\nR2_ACCESS_KEY_ID=%q\nR2_SECRET_ACCESS_KEY=%q\n' \
  "$ACCOUNT" "$BUCKET" "$ENDPOINT" "$KEY_ID" "$SECRET" > "$TMP"
unset SECRET KEY_ID

echo "A testar o acesso ao bucket..."
# Cada passo verifica o próprio resultado: dentro de `( ... ) || ...` o bash ignora o set -e, e foi
# assim que a 1.ª versão deste script deu «OK» depois de um erro do rclone.
probe() (
  r2_load "$TMP" || exit 1
  PROBE="r2:$R2_BUCKET/_teste/ligacao-$(date -u +%Y%m%dT%H%M%SZ).txt"
  VALUE="versaostudio $(date -u +%s)"
  printf '%s' "$VALUE" | r2_rclone rcat "$PROBE"   || { echo "escrita falhou" >&2; exit 1; }
  GOT="$(r2_rclone cat "$PROBE")"                   || { echo "leitura falhou" >&2; exit 1; }
  [ "$GOT" = "$VALUE" ]                            || { echo "leitura diferente da escrita" >&2; exit 1; }
  r2_rclone deletefile "$PROBE"                     || { echo "apagamento falhou" >&2; exit 1; }
)
probe || { rm -f "$TMP"; die "o teste ao bucket falhou; nada foi guardado. Confirmar Account ID, bucket e permissões do token."; }

mv "$TMP" "$SECRETS"
echo "Configurado: escrita, leitura e apagamento no bucket OK. Credenciais em $SECRETS (600)."
echo "Próximo passo: /opt/versaostudio/app/deploy/backup.sh"
