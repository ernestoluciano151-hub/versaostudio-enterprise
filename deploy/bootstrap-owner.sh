#!/usr/bin/env bash
# Primeiro OWNER da plataforma (P-10, docs/security/secrets-and-owner-bootstrap.md §4.3).
# Corre como «deploy», numa sessão SSH interactiva; não há outro caminho para criar um OWNER:
#
#   ssh -t deploy@<ip> /opt/versaostudio/app/deploy/bootstrap-owner.sh
#   ssh -t deploy@<ip> /opt/versaostudio/app/deploy/bootstrap-owner.sh --reset-password
#
# Pergunta nome, e-mail, organização e palavra-passe (duas vezes, sem eco). A palavra-passe nunca
# passa por argumentos, variáveis de ambiente nem ficheiros. Cria numa só transacção o utilizador,
# a conta (hash argon2id da própria aplicação), a organização e o OWNER, e regista no AuditLog quem
# correu o comando. Recusa se a plataforma já tiver uma organização. No primeiro login, a
# aplicação obriga o OWNER a configurar o 2FA antes de entrar no backoffice.
#
# --reset-password: nova palavra-passe para um OWNER activo; termina todas as sessões; auditado.
set -euo pipefail

die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }
[ -t 0 ] && [ -t 1 ] || die "correr numa sessão interactiva (ssh -t)."
case "${1:-}" in
  ""|--reset-password) ;;
  *) die "uso: bootstrap-owner.sh [--reset-password] (a palavra-passe é sempre pedida no terminal)." ;;
esac

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null)" || die "sem versão instalada: correr primeiro deploy/deploy.sh."
cd "$BASE_DIR/app"

# Quem correu fica no AuditLog: o utilizador do sistema (o original, se veio por sudo) e o anfitrião.
APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm \
  -e OPERATOR_USER="${SUDO_USER:-$(id -un)}" -e OPERATOR_HOST="$(hostname)" \
  migrate node dist/ops/bootstrap-owner.mjs "$@"
