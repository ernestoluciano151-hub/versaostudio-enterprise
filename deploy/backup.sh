#!/usr/bin/env bash
# Cópia de segurança do PostgreSQL, verificada, com cópia cifrada fora do servidor. Corre como «deploy».
#
#   deploy/backup.sh            # diária (cron, deploy/README.md §5)
#   deploy/backup.sh pre-deploy # antes de migrações (chamado pelo deploy.sh)
#
# 1. pg_dump -Fc (restaura tabela a tabela, comprimido). O pg_restore --list tem de ler o ficheiro
#    inteiro; um dump truncado falha aqui e não fica a fingir que existe uma cópia.
# 2. Cópia fora do servidor (Cloudflare R2), cifrada com age para uma CHAVE PÚBLICA
#    (shared/backup_age_recipient). A chave privada não está no servidor: quem obtiver o bucket, ou
#    o próprio servidor, não lê as cópias antigas. Credenciais em shared/secrets/r2_backup.env,
#    escritas pelo deploy/configure-offsite-backup.sh (R2_ENDPOINT opcional: jurisdição UE).
#
# Saída: 0 tudo bem · 1 cópia local falhou · 2 cópia local OK, envio para o R2 falhou ·
#        3 cópia local OK, R2 por configurar. Na pre-deploy, uma falha no R2 só avisa (o deploy segue
#        com a cópia local).
set -euo pipefail

BASE_DIR="/opt/versaostudio"
SHARED_DIR="$BASE_DIR/shared"
BACKUP_DIR="$BASE_DIR/backups"
KEEP_DAYS="${KEEP_DAYS:-14}"
OFFSITE_KEEP_DAYS="${OFFSITE_KEEP_DAYS:-35}"
LABEL="${1:-daily}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/versaostudio-$STAMP-$LABEL.dump"
OFFSITE_ENV="$SHARED_DIR/secrets/r2_backup.env"
RECIPIENT="$SHARED_DIR/backup_age_recipient"

cd "$BASE_DIR/app"
APP_TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null || echo none)"
export APP_TAG
compose() { docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

umask 077
compose exec -T postgres pg_dump -U versaostudio_owner -d versaostudio -Fc < /dev/null > "$FILE.partial"
compose exec -T postgres pg_restore --list < "$FILE.partial" > /dev/null \
  || { rm -f "$FILE.partial"; echo "ERRO: cópia inválida, descartada." >&2; exit 1; }
mv "$FILE.partial" "$FILE"
echo "Cópia local: $FILE ($(du -h "$FILE" | cut -f1))"

find "$BACKUP_DIR" -name 'versaostudio-*-daily.dump' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'versaostudio-*-pre-deploy.dump' -mtime +"$KEEP_DAYS" -delete

# Num subshell: as credenciais do R2 não ficam no ambiente do resto do script.
offsite() (
  set -euo pipefail
  # shellcheck disable=SC1090
  set -a; . "$OFFSITE_ENV"; set +a
  : "${R2_ACCOUNT_ID:?}" "${R2_BUCKET:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
  [ -s "$RECIPIENT" ] || { echo "ERRO: falta a chave pública em $RECIPIENT." >&2; exit 1; }
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ACL=private \
         RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
         RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT:-https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com}" \
         RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
         RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
  ENC="$FILE.age"
  REMOTE="r2:$R2_BUCKET/$LABEL/$(basename "$ENC")"
  trap 'rm -f "$ENC"' EXIT
  age -R "$RECIPIENT" -o "$ENC" "$FILE"
  # O rclone confirma o MD5 depois do envio; aqui confirma-se também o tamanho no destino.
  rclone copyto "$ENC" "$REMOTE"
  REMOTE_SIZE="$(rclone lsf --format s "$REMOTE")"
  [ "$REMOTE_SIZE" = "$(stat -c %s "$ENC")" ] || { echo "ERRO: tamanho no R2 ($REMOTE_SIZE) diferente do local." >&2; exit 1; }
  echo "Cópia fora do servidor: $REMOTE ($REMOTE_SIZE bytes, cifrada)"
  rclone delete --min-age "${OFFSITE_KEEP_DAYS}d" "r2:$R2_BUCKET/$LABEL/"
)

if [ ! -f "$OFFSITE_ENV" ]; then
  echo "AVISO: cópia fora do servidor por configurar (deploy/configure-offsite-backup.sh)." >&2
  [ "$LABEL" = "pre-deploy" ] && exit 0
  exit 3
fi
# Não chamar como `if offsite`: numa condição o bash ignora o set -e dentro da função, e um age ou
# rclone falhado deixaria correr os passos seguintes. Assim o primeiro erro termina o subshell.
set +e
offsite
OFFSITE_RC=$?
set -e
if [ "$OFFSITE_RC" -eq 0 ]; then
  date -u +%Y-%m-%dT%H:%M:%SZ > "$SHARED_DIR/last_offsite_backup"
else
  echo "ERRO: envio para o R2 falhou; a cópia local está em $FILE." >&2
  [ "$LABEL" = "pre-deploy" ] && exit 0
  exit 2
fi
