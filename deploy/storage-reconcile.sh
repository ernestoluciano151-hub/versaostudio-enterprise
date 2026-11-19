#!/usr/bin/env bash
# Reconciliação diária base ↔ R2 dos ficheiros (ST-4.4, STORAGE-ARCHITECTURE.md §6.3). Corre pelo
# cron (deploy/system/apply.sh, 04:30 UTC) como «deploy», num contentor descartável «storage-tools».
# Compara os ficheiros registados com os objectos de cada org/{id}/ e com os contadores de
# consumo, e grava o resultado em StorageReconciliation (o painel mostra a última). Reporta: nunca
# apaga nem corrige. Uma divergência fica como AVISO em monitoring/alerts.log; uma falha da própria
# tarefa, como CRITICO.
#
#   deploy/storage-reconcile.sh        # à mão: mesma coisa, com a saída no terminal
set -uo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
ALERTS="$BASE_DIR/monitoring/alerts.log"
TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null)" || { echo "ERRO: sem versão instalada." >&2; exit 2; }
cd "$BASE_DIR/app" || exit 2
mkdir -p "$BASE_DIR/monitoring"

now() { date -u +%FT%TZ; }
echo "== $(now) reconciliação do armazenamento ($TAG)"
APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T storage-tools </dev/null
rc=$?
case "$rc" in
  0) now > "$SHARED_DIR/last_storage_reconcile" ;;
  1) now > "$SHARED_DIR/last_storage_reconcile"
     echo "$(now) AVISO armazenamento: divergências entre a base e o R2 (ver o painel de armazenamento e storage-reconcile.log)" >> "$ALERTS" ;;
  3) echo "R2_FILES_* por configurar: nada a reconciliar." ;;
  *) echo "$(now) CRITICO reconciliação do armazenamento falhou (saída $rc)" >> "$ALERTS" ;;
esac
exit "$rc"
