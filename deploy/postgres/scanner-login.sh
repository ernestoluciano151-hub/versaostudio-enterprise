#!/usr/bin/env bash
# Activa o login do papel do verificador de ficheiros (versaostudio_scanner, ADR-022) com a
# palavra-passe do servidor. Corre no deploy (deploy/deploy.sh), depois das migrações, como
# «deploy»; idempotente.
#
#   deploy/postgres/scanner-login.sh <ficheiro do segredo>
#
# O papel nasce sem login (migração 20261121090000, deploy/postgres/init/02-app-role.sh): as
# migrações não conhecem segredos. A palavra-passe é criada pelo deploy/setup-secrets.sh (64
# caracteres hexadecimais) e nunca aparece na linha de comandos nem no terminal: segue pelo stdin
# do psql, numa sessão sem registo de instruções (log_statement, log_min_duration_statement e
# log_min_error_statement desligados só para ela: uma instrução que falhe também não vai para o log). O servidor guarda-a como SCRAM-SHA-256 (password_encryption do Postgres 16).
set -euo pipefail

SECRET_FILE="${1:?uso: scanner-login.sh <ficheiro do segredo>}"
SHARED_DIR="${SHARED_DIR:-/opt/versaostudio/shared}"

[ -r "$SECRET_FILE" ] || { echo "ERRO: $SECRET_FILE ilegível para $(id -un) (root:$(id -g) 440)." >&2; exit 1; }
pw="$(tr -d '\n' < "$SECRET_FILE")"
[[ "$pw" =~ ^[0-9a-f]{64}$ ]] || { echo "ERRO: $SECRET_FILE não tem o formato esperado (64 hex; deploy/setup-secrets.sh)." >&2; exit 1; }

{
  printf "SET log_statement = 'none';\nSET log_min_duration_statement = -1;\nSET log_min_error_statement = panic;\n"
  printf "ALTER ROLE versaostudio_scanner WITH LOGIN PASSWORD '%s';\n" "$pw"
} | docker compose --env-file "$SHARED_DIR/compose.env" exec -T postgres \
      psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 -q >/dev/null
unset pw
echo "versaostudio_scanner: login activo"
