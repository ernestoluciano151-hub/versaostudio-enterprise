#!/usr/bin/env bash
# Cópia de segurança do PostgreSQL, verificada. Corre como «deploy».
#
#   deploy/backup.sh            # diária (cron, deploy/README.md §5)
#   deploy/backup.sh pre-deploy # antes de migrações (chamado pelo deploy.sh)
#
# Formato custom do pg_dump (-Fc): restaura tabela a tabela e é comprimido.
# Verificação: o pg_restore --list tem de ler o ficheiro inteiro; um dump truncado falha aqui
# e não fica a fingir que existe uma cópia.
#
# PENDENTE (EXECUTION-LOG): cópia fora do servidor, cifrada, para um bucket R2 separado.
# Uma cópia só no mesmo disco não sobrevive à perda do servidor.
set -euo pipefail

BASE_DIR="/opt/versaostudio"
BACKUP_DIR="$BASE_DIR/backups"
KEEP_DAYS="${KEEP_DAYS:-14}"
LABEL="${1:-daily}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/versaostudio-$STAMP-$LABEL.dump"

cd "$BASE_DIR/app"
compose() { docker compose --env-file "$BASE_DIR/shared/compose.env" "$@"; }

umask 077
APP_TAG="$(cat "$BASE_DIR/shared/current_tag" 2>/dev/null || echo none)" \
  compose exec -T postgres pg_dump -U versaostudio_owner -d versaostudio -Fc > "$FILE.partial"

APP_TAG="$(cat "$BASE_DIR/shared/current_tag" 2>/dev/null || echo none)" \
  compose exec -T postgres pg_restore --list < "$FILE.partial" > /dev/null \
  || { rm -f "$FILE.partial"; echo "ERRO: cópia inválida, descartada." >&2; exit 1; }

mv "$FILE.partial" "$FILE"
echo "Cópia: $FILE ($(du -h "$FILE" | cut -f1))"

find "$BACKUP_DIR" -name 'versaostudio-*-daily.dump' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'versaostudio-*-pre-deploy.dump' -mtime +"$KEEP_DAYS" -delete
