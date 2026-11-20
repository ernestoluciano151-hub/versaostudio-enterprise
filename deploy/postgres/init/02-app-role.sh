#!/bin/sh
# Cria o papel com que a aplicação se liga (versaostudio_app). Corre uma vez, no primeiro arranque.
#
# Porque existe: o dono das tabelas (versaostudio_owner, usado só pelas migrações) não pode revogar
# privilégios a si próprio. Para o livro-razão e a auditoria serem imutáveis (REVOKE UPDATE, DELETE)
# a aplicação tem de usar outro papel. Ver docs/ESTADO.md §5.
#
# Por SQL e com o mínimo: LOGIN, sem SUPERUSER, sem CREATEDB, sem CREATEROLE, sem criar tabelas.
set -eu

if [ -n "${PG_APP_PASSWORD_FILE:-}" ]; then
  [ -r "$PG_APP_PASSWORD_FILE" ] || {
    echo "ERRO: $PG_APP_PASSWORD_FILE ilegível para $(id -un). No anfitrião: chgrp 70 e chmod 640 (deploy/hetzner-setup.sh)." >&2
    exit 1
  }
  PG_APP_PASSWORD="$(cat "$PG_APP_PASSWORD_FILE")"
fi
: "${PG_APP_PASSWORD:?falta PG_APP_PASSWORD ou PG_APP_PASSWORD_FILE}"

psql -v ON_ERROR_STOP=1 -v app_password="$PG_APP_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE versaostudio_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION
  PASSWORD :'app_password';

GRANT CONNECT ON DATABASE versaostudio TO versaostudio_app;
GRANT USAGE ON SCHEMA public TO versaostudio_app;

-- Tabelas e sequências criadas no futuro pelas migrações (papel versaostudio_owner) ficam
-- automaticamente acessíveis à aplicação. As tabelas imutáveis retiram depois UPDATE e DELETE
-- na própria migração.
ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO versaostudio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO versaostudio_app;

-- Verificador de ficheiros (ADR-022): sem login até o deploy/postgres/scanner-login.sh o activar com
-- o segredo do servidor. Criado aqui para que um pg_restore num servidor novo encontre o papel nos
-- GRANT das funções; a migração 20261121090000 cria-o nas bases que já existiam.
CREATE ROLE versaostudio_scanner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;

-- O dono liga-se explicitamente (o REVOKE ... FROM PUBLIC em 01 também o afectaria).
GRANT CONNECT ON DATABASE versaostudio TO versaostudio_owner;
SQL
