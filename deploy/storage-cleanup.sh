#!/usr/bin/env bash
# Limpeza horária do armazenamento. Corre pelo cron (deploy/system/apply.sh, de hora a hora) como
# «deploy», no contentor descartável «storage-tools».
# 1. Uploads abandonados (ST-5.2, STORAGE-ARCHITECTURE.md §5.6): aborta no R2 e marca ABORTED os
#    por concluir há mais de 24 h, libertando a reserva da quota. A regra de 7 dias do bucket apanha
#    o que escapar.
# 2. Eliminação definitiva (fase 7, D1): tira do R2 os ficheiros eliminados há mais de 30 dias e
#    conclui os pedidos à mão que ficaram a meio. Nunca toca num ficheiro activo.
# O que ficou por fazer (R2 em falha) conta como AVISO e repete-se na hora seguinte; uma falha da
# tarefa, como CRITICO.
#
#   deploy/storage-cleanup.sh        # à mão: mesma coisa, com a saída no terminal
set -uo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
ALERTS="$BASE_DIR/monitoring/alerts.log"
TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null)" || { echo "ERRO: sem versão instalada." >&2; exit 2; }
cd "$BASE_DIR/app" || exit 2
mkdir -p "$BASE_DIR/monitoring"

now() { date -u +%FT%TZ; }
APP_TAG="$TAG" docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T storage-tools node dist/ops/storage-cleanup.mjs </dev/null
rc=$?
case "$rc" in
  0) now > "$SHARED_DIR/last_storage_cleanup" ;;
  1) now > "$SHARED_DIR/last_storage_cleanup"
     echo "$(now) AVISO armazenamento: uploads abandonados ou eliminações definitivas por concluir no R2 (ver storage-cleanup.log)" >> "$ALERTS" ;;
  3) echo "R2_FILES_* por configurar: nada a limpar." ;;
  *) echo "$(now) CRITICO limpeza do armazenamento falhou (saída $rc)" >> "$ALERTS" ;;
esac
exit "$rc"
